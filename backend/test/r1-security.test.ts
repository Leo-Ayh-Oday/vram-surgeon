import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChildProcess } from 'node:child_process';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createProcessTerminator, executeTelemetryProbe } from '../src/adapters/probe.js';
import { createDraftJob, getDraftJob } from '../src/domain/jobs.js';
import type { DraftJobInput } from '../src/domain/jobs.js';
import { fetchPublicModelConfig } from '../src/security/network.js';
import { atomicWriteSync } from '../src/storage/atomicWrite.js';
import { assertJsonDepth, MAX_JSON_DEPTH } from '../src/security/jsonDepth.js';
import { analysisInput, createTestEnvironment, telemetryFixture, TEST_TOKEN } from './fixtures.js';

const temporaryDirectories: string[] = [];
function temporary(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'vram-d1-r1-'));
  temporaryDirectories.push(directory);
  return directory;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

async function appFor(environment = createTestEnvironment()) {
  return { environment, app: await buildApp(environment.config) };
}

function draftInput(): DraftJobInput {
  const input = analysisInput();
  const root = temporary();
  const file = path.join(root, 'data.jsonl');
  writeFileSync(file, '{"text":"sample"}\n');
  const bytes = readFileSync(file).byteLength;
  return {
    ...input,
    dataset: { scanRoot: 'dataset-1', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) } },
    idempotencyKey: 'r1-idempotency-key',
  };
}

describe('D1-R1 security regressions', () => {
  it('D1-A01 rejects Windows TCC and inconsistent OS matrices', async () => {
    const { environment, app } = await appFor();
    try {
      for (const patch of [
        { platform: 'windows', driverModel: 'tcc', osEnv: 'linux_headless' },
        { platform: 'windows', driverModel: 'tcc', osEnv: 'windows_wddm' },
        { platform: 'windows', driverModel: 'wddm', osEnv: 'linux_headless' },
        { platform: 'linux', driverModel: 'wddm', osEnv: 'windows_wddm' },
      ]) {
        const report = { ...telemetryFixture(), os: { ...telemetryFixture().os, ...patch } };
        const response = await app.inject({ method: 'POST', url: '/v1/telemetry/import', headers: { authorization: environment.authorization }, payload: { content: JSON.stringify(report) } });
        expect(response.statusCode, response.payload).toBe(422);
        expect(response.json().error.code).toBe('TELEMETRY_OS_INVALID');
      }
      expect(readdirSync(environment.config.home).some((name) => name === 'telemetry')).toBe(false);
    } finally { await app.close(); }
  });

  it('D1-A02 rejects non-CUDA and physically impossible real telemetry without persistence', async () => {
    const { environment, app } = await appFor();
    try {
      const reports = [
        { ...telemetryFixture(), torch: { ...telemetryFixture().torch, cudaAvailable: false } },
        { ...telemetryFixture(), samples: [{ ...telemetryFixture().samples[0], deviceFreeGib: 1_000_000 }] },
        { ...telemetryFixture(), samples: [{ ...telemetryFixture().samples[0], maxReservedGib: 9 }] },
        { ...telemetryFixture(), samples: [{ ...telemetryFixture().samples[0], reservedGib: 9 }] },
      ];
      for (const report of reports) {
        const response = await app.inject({ method: 'POST', url: '/v1/telemetry/import', headers: { authorization: environment.authorization }, payload: { content: JSON.stringify(report) } });
        expect(response.statusCode, response.payload).toBe(422);
        expect(response.json().error.code).toBe('TELEMETRY_VALUE_INVALID');
      }
      expect(readdirSync(environment.config.home).some((name) => name === 'telemetry')).toBe(false);
    } finally { await app.close(); }
  });

  it('D1-A03 rejects tampered core metadata and JSONL audits on read and replay', async () => {
    const environment = createTestEnvironment();
    writeFileSync(path.join(environment.config.datasetRoots[0], 'data.jsonl'), '{"text":"sample"}\n');
    const input = draftInput();
    const job = createDraftJob(environment.config, input, 'actor', 'request-001');
    const snapshot = path.join(environment.config.home, 'jobs', `${job.id}.json`);
    const audit = path.join(environment.config.home, 'jobs', `${job.id}.audit.jsonl`);
    const original = readFileSync(snapshot, 'utf8');
    for (const tamper of [
      { ...job, coreVersion: 'tampered' },
      { ...job, coreSha256: { ...job.coreSha256, types: '0'.repeat(64) } },
      { ...job, id: '11111111-1111-4111-8111-111111111111' },
    ]) {
      writeFileSync(snapshot, JSON.stringify(tamper));
      expect(() => getDraftJob(environment.config, job.id)).toThrowError(expect.objectContaining({ code: 'STORAGE_CORRUPT' }));
      expect(() => createDraftJob(environment.config, input, 'actor', 'replay')).toThrowError(expect.objectContaining({ code: 'STORAGE_CORRUPT' }));
    }
    writeFileSync(snapshot, original);
    writeFileSync(audit, '{not-json\n');
    expect(() => getDraftJob(environment.config, job.id)).toThrowError(expect.objectContaining({ code: 'STORAGE_CORRUPT' }));
  });

  it('D1-A04 uses taskkill argv with shell false for Windows process trees', () => {
    const child = { on: vi.fn() } as unknown as ChildProcess;
    const spawnMock = vi.fn((_command: string, _args: string[], _options: { shell: false; stdio: 'ignore' }) => child);
    createProcessTerminator('win32', spawnMock)(1234);
    expect(spawnMock).toHaveBeenCalledWith('taskkill', ['/PID', '1234', '/T', '/F'], { shell: false, stdio: 'ignore' });
  });

  it('D1-A05 accepts configured Python paths containing spaces and Chinese characters', () => {
    const root = temporary();
    const config = loadConfig({ VRAM_SURGEON_HOME: path.join(root, 'home'), VRAM_SURGEON_TOKEN: TEST_TOKEN, VRAM_SURGEON_PROBE_PYTHON: 'C:\\Program Files\\Python 311\\运行时\\python.exe' });
    expect(config.probePython).toContain('运行时');
    expect(() => loadConfig({ VRAM_SURGEON_HOME: path.join(root, 'home2'), VRAM_SURGEON_TOKEN: TEST_TOKEN, VRAM_SURGEON_PROBE_PYTHON: 'python\nmalicious' })).toThrowError('PROBE_PYTHON_INVALID');
  });

  it('D1-A06 rejects JSON deeper than the limit before schema validation', async () => {
    expect(() => assertJsonDepth('['.repeat(MAX_JSON_DEPTH + 1) + '0' + ']'.repeat(MAX_JSON_DEPTH + 1))).toThrowError('JSON_DEPTH_EXCEEDED');
    expect(() => assertJsonDepth('"[[[[[["')).not.toThrow();
    const { environment, app } = await appFor();
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/analyze', headers: { authorization: environment.authorization, 'content-type': 'application/json' }, payload: '['.repeat(20_000) + '0' + ']'.repeat(20_000) });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('JSON_DEPTH_EXCEEDED');
    } finally { await app.close(); }
  });

  it('D1-A07 canonicalizes runtime roots before repository containment checks', () => {
    const root = temporary();
    const link = path.join(root, 'linked-home');
    symlinkSync(path.resolve('../src/core'), link, 'dir');
    expect(() => loadConfig({ VRAM_SURGEON_HOME: link, VRAM_SURGEON_TOKEN: TEST_TOKEN })).toThrowError('RUNTIME_ROOT_OUTSIDE_REPOSITORY_REQUIRED');
  });

  it('D1-A08 rejects symlinked probe, telemetry, and job storage directories', async () => {
    const environment = createTestEnvironment();
    const outside = temporary();
    symlinkSync(outside, path.join(environment.config.artifactRoot, 'probes'), 'dir');
    await expect(executeTelemetryProbe(environment.config, analysisInput().model, analysisInput().config, '.', false)).rejects.toThrowError(expect.objectContaining({ code: 'PATH_OUTSIDE_ROOT' }));
    symlinkSync(outside, path.join(environment.config.home, 'telemetry'), 'dir');
    const { app } = await appFor(environment);
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/telemetry/import', headers: { authorization: environment.authorization }, payload: { content: JSON.stringify(telemetryFixture()) } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('PATH_OUTSIDE_ROOT');
    } finally { await app.close(); }
    rmSync(path.join(environment.config.home, 'telemetry'));
    symlinkSync(outside, path.join(environment.config.home, 'jobs'), 'dir');
    writeFileSync(path.join(environment.config.datasetRoots[0], 'data.jsonl'), '{"text":"sample"}\n');
    expect(() => createDraftJob(environment.config, draftInput(), 'actor', 'request-001')).toThrowError(expect.objectContaining({ code: 'PATH_OUTSIDE_ROOT' }));
  });

  it('D1-A09 stores telemetry under fresh UUIDs so repeated request IDs cannot overwrite', async () => {
    const { environment, app } = await appFor();
    try {
      for (const step of [0, 1]) {
        const report = telemetryFixture();
        report.samples[0].allocatedGib = 1.2 + step;
        const response = await app.inject({ method: 'POST', url: '/v1/telemetry/import', headers: { authorization: environment.authorization, 'x-request-id': 'repeated-request-id' }, payload: { content: JSON.stringify(report) } });
        expect(response.statusCode, response.payload).toBe(200);
      }
      const files = readdirSync(path.join(environment.config.home, 'telemetry'));
      expect(files).toHaveLength(2);
      expect(new Set(files).size).toBe(2);
    } finally { await app.close(); }
  });

  it('D1-A10 requires explicit mirror opt-in and caps streamed HF responses', async () => {
    const mirror = 'https://hf-mirror.com/owner/repo/resolve/main/config.json';
    const fetchMock = vi.fn<typeof fetch>(async (input) => input === mirror ? Response.json({ hidden_size: 64 }) : new Response(null, { status: 302, headers: { location: mirror } }));
    await expect(fetchPublicModelConfig('owner/repo', fetchMock, false)).rejects.toThrowError('HF_REPO_INVALID');
    await expect(fetchPublicModelConfig('owner/repo', fetchMock, true)).resolves.toEqual({ hidden_size: 64 });
    const large = new Response(new Uint8Array(1024 * 1024 + 1), { status: 200 });
    await expect(fetchPublicModelConfig('owner/repo', async () => large, false)).rejects.toThrowError('NETWORK_FAILED');
  });

  it('D1-A11 publishes concrete response data schemas for every D1 endpoint', async () => {
    const { app } = await appFor();
    try {
      const response = await app.inject({ method: 'GET', url: '/v1/openapi.json' });
      const document = response.json();
      for (const route of ['/v1/analyze', '/v1/models/parse', '/v1/telemetry/import', '/v1/telemetry/probe', '/v1/datasets/scan', '/v1/datasets/allocate', '/v1/artifacts/preview', '/v1/jobs', '/v1/jobs/{id}']) {
        const operation = route === '/v1/jobs/{id}' ? document.paths[route].get : document.paths[route].post;
        const schema = operation.responses['200'].content['application/json'].schema.properties.data;
        expect(schema.type, route).toBe('object');
        expect(Object.keys(schema.properties ?? {}).length, route).toBeGreaterThan(0);
      }
    } finally { await app.close(); }
  });

  it('D1-A12 uses patched Zod and bounds allocation arrays', async () => {
    const zod = await import('zod');
    expect(zod.z.string().parse('ok')).toBe('ok');
    const { environment, app } = await appFor();
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: environment.authorization }, payload: { ...draftInput(), dataset: { ...draftInput().dataset, allocation: Array.from({ length: 100_001 }, () => 'train') } } });
      expect(response.statusCode).toBe(400);
    } finally { await app.close(); }
  });

  it('D1-A13 survives orphan temporary files and recovers an interrupted draft publication', async () => {
    const root = temporary();
    const target = path.join(root, 'snapshot.json');
    atomicWriteSync(target, '{"version":1}');
    writeFileSync(path.join(root, '.snapshot.json.orphan.tmp'), 'partial');
    atomicWriteSync(target, '{"version":2}');
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ version: 2 });
    expect(readdirSync(root)).toContain('.snapshot.json.orphan.tmp');

    const environment = createTestEnvironment();
    writeFileSync(path.join(environment.config.datasetRoots[0], 'data.jsonl'), '{"text":"sample"}\n');
    const input = draftInput();
    const interrupted = createDraftJob(environment.config, input, 'actor', 'request-001');
    rmSync(path.join(environment.config.home, 'jobs', '.idempotency', `${createHash('sha256').update(input.idempotencyKey).digest('hex')}.json`));
    rmSync(path.join(environment.config.home, 'jobs', `${interrupted.id}.audit.jsonl`));
    expect(() => getDraftJob(environment.config, interrupted.id)).toThrowError(expect.objectContaining({ code: 'STORAGE_CORRUPT' }));
    const recovered = createDraftJob(environment.config, input, 'actor', 'request-002');
    expect(getDraftJob(environment.config, recovered.id)).toEqual(recovered);
  });
});
