import fs, { type ChildProcess } from 'node:fs';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildApp } from '../../../backend/src/app.js';
import { loadConfig } from '../../../backend/src/config.js';
import { createProcessTerminator, executeTelemetryProbe } from '../../../backend/src/adapters/probe.js';
import type { ProbeRunner } from '../../../backend/src/adapters/probe.js';
import { createDraftJob } from '../../../backend/src/domain/jobs.js';
import { fetchPublicModelConfig, safeModelFetch } from '../../../backend/src/security/network.js';
import { computeVramBreakdown, diagnoseOom, generateArtifacts, solveAutoHeal } from '../../../src/core/index.js';
import {
  analysisInput,
  createTestEnvironment,
  hfConfig,
  seedDatasetFiles,
  seedModelConfig,
  telemetryFixture,
} from '../../../backend/test/fixtures.js';

const repositoryRoot = path.resolve(import.meta.dirname, '../../..');
const evidenceDirectory = path.resolve(import.meta.dirname);
const SwaggerParser = createRequire(new URL('../../../backend/package.json', import.meta.url))('@apidevtools/swagger-parser') as {
  validate(document: unknown): Promise<unknown>;
};
const environment = createTestEnvironment();
const app = await buildApp(environment.config);
const address = await app.listen({ host: '127.0.0.1', port: 0 });
const base = address;
const authorization = environment.authorization;
const gates: Array<Record<string, unknown>> = [];
const findings: Array<Record<string, unknown>> = [];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function gate(name: string, ok: boolean, evidence: Record<string, unknown> = {}): void {
  gates.push({ name, ok, ...evidence });
}

async function finding(id: string, action: () => Promise<Record<string, unknown>> | Record<string, unknown>): Promise<void> {
  try {
    const evidence = await action();
    findings.push({ id, status: 'CLOSED', ...evidence });
  } catch (error) {
    findings.push({ id, status: 'OPEN', error: (error as Error).message });
  }
}

async function request(
  endpoint: string,
  options: { method?: 'GET' | 'POST' | 'OPTIONS'; payload?: unknown; rawBody?: string; expected?: number; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers; text: string }> {
  const response = await fetch(`${base}${endpoint}`, {
    method: options.method ?? (options.payload === undefined && options.rawBody === undefined ? 'GET' : 'POST'),
    headers: { authorization, 'content-type': 'application/json', ...options.headers },
    ...(options.rawBody !== undefined ? { body: options.rawBody } : options.payload !== undefined ? { body: JSON.stringify(options.payload) } : {}),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { body = { raw: text }; }
  return { status: response.status, body, headers: response.headers, text };
}

function dataOf<T>(response: { body: Record<string, unknown> }): T {
  return response.body.data as T;
}

function errorCode(response: { body: Record<string, unknown> }): string | undefined {
  return (response.body.error as { code?: string } | undefined)?.code;
}

function telemetryFiles(): string[] {
  const directory = path.join(environment.config.home, 'telemetry');
  try { return readdirSync(directory).filter((name) => name.endsWith('.json')); } catch { return []; }
}

try {
  const input = analysisInput();
  const health = await request('/health', { expected: 200 });
  const healthData = dataOf<{ coreVersion: string; coreSha256: Record<string, string>; capabilities: Record<string, boolean> }>(health);
  gate('GET /health', health.status === 200 && Object.keys(healthData.coreSha256).length === 13 && healthData.capabilities.training === false, { status: health.status });

  const openApiResponse = await request('/v1/openapi.json', { expected: 200 });
  const openApi = openApiResponse.body;
  await SwaggerParser.validate(openApi);
  writeFileSync(path.join(evidenceDirectory, 'openapi.json'), `${JSON.stringify(openApi, null, 2)}\n`);
  gate('OpenAPI 3.1 Parser', openApiResponse.status === 200 && openApi.openapi === '3.1.0', { status: openApiResponse.status, version: openApi.openapi });

  const oomLog = 'CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 8.00 GiB.';
  const analyze = await request('/v1/analyze', { payload: { ...input, oomLog }, expected: 200 });
  const analyzeData = dataOf<Record<string, unknown>>(analyze);
  const breakdown = computeVramBreakdown(input.gpu, input.model, input.config);
  const diagnosis = diagnoseOom(oomLog, { breakdown });
  const plan = solveAutoHeal(input.gpu, input.model, input.config, diagnosis);
  gate('analyze equals frozen core', JSON.stringify(analyzeData.breakdown) === JSON.stringify(breakdown)
    && JSON.stringify(analyzeData.diagnosis) === JSON.stringify(diagnosis)
    && JSON.stringify(analyzeData.previewPlan) === JSON.stringify(plan), { status: analyze.status });

  const artifacts = await request('/v1/artifacts/preview', { payload: input, expected: 200 });
  const artifactsData = dataOf<Record<string, unknown>>(artifacts);
  gate('artifacts equals frozen core', JSON.stringify(artifactsData.artifacts) === JSON.stringify(generateArtifacts(input.model, input.gpu, input.config, breakdown))
    && JSON.stringify(artifactsData.breakdown) === JSON.stringify(breakdown), { status: artifacts.status });

  const inlineModel = await request('/v1/models/parse', { payload: { mode: 'local', content: JSON.stringify(hfConfig()) }, expected: 200 });
  const modelPath = seedModelConfig(environment.config);
  const fileModel = await request('/v1/models/parse', { payload: { mode: 'local', filePath: modelPath }, expected: 200 });
  const networkDisabled = await request('/v1/models/parse', { payload: { mode: 'huggingface', repoId: 'Qwen/Qwen2.5-7B-Instruct', allowNetwork: true }, expected: 403 });
  gate('models parse local inline/file and disabled HF', inlineModel.status === 200 && fileModel.status === 200 && networkDisabled.status === 403, { inline: inlineModel.status, file: fileModel.status, hf: networkDisabled.status });

  const mockContent = readFileSync(path.join(repositoryRoot, 'python-probe/sample_rtx5050_telemetry.json'), 'utf8');
  const mockImport = await request('/v1/telemetry/import', { payload: { content: mockContent, expectedGpuId: input.gpu.id }, expected: 200 });
  const mockData = dataOf<{ mock: boolean; calibrationRecorded: boolean }>(mockImport);
  const realImport = await request('/v1/telemetry/import', { payload: { content: JSON.stringify(telemetryFixture()), expectedGpuId: input.gpu.id }, expected: 200 });
  const realData = dataOf<{ mock: boolean; calibrationRecorded: boolean }>(realImport);
  gate('telemetry mock isolation and real import', mockData.mock && !mockData.calibrationRecorded && !realData.mock && realData.calibrationRecorded, { mock: mockData, real: { mock: realData.mock, calibrationRecorded: realData.calibrationRecorded } });

  const probe = await request('/v1/telemetry/probe', { payload: { model: input.model, config: input.config, expectedGpuId: input.gpu.id }, expected: 503 });
  gate('real GPU probe honestly PENDING', probe.status === 503 && errorCode(probe) === 'PROBE_UNAVAILABLE', { status: probe.status, code: errorCode(probe) });

  seedDatasetFiles(environment.config);
  const scan = await request('/v1/datasets/scan', { payload: { root: 'datasets' }, expected: 200 });
  const scanData = dataOf<{ files: Array<{ path: string; sizeBytes: number }>; totalBytes: number }>(scan);
  const files = scanData.files.map(({ path: filePath, sizeBytes }) => ({ path: filePath, sizeBytes }));
  const allocation = await request('/v1/datasets/allocate', { payload: { files, ratios: [0.5, 0.25, 0.25], seed: 'r1-audit' }, expected: 200 });
  const allocationData = dataOf<{ tokenEstimate: { exact: boolean; method: string; estimatedTokens: number } }>(allocation);
  gate('dataset scan/allocate truthfulness', scanData.files.length === 4 && allocationData.tokenEstimate.exact === false
    && allocationData.tokenEstimate.method === 'bytes_div_4' && allocationData.tokenEstimate.estimatedTokens === Math.ceil(scanData.totalBytes / 4), { fileCount: scanData.files.length, tokenEstimate: allocationData.tokenEstimate });

  const draft = {
    ...input,
    dataset: {
      scanRoot: 'fixture-dataset',
      allocation: scanData.files.map((_, index) => index < 2 ? 'train' : index === 2 ? 'validation' : 'test'),
      files,
      tokenEstimate: allocationData.tokenEstimate,
    },
    idempotencyKey: 'r1-audit-draft-key',
  };
  const created = await request('/v1/jobs', { payload: draft, expected: 200 });
  const job = dataOf<{ id: string; status: string }>(created);
  const fetched = await request(`/v1/jobs/${job.id}`, { expected: 200 });
  const repeated = await request('/v1/jobs', { payload: draft, expected: 200 });
  gate('draft create/get/idempotency', job.status === 'draft' && fetched.status === 200 && dataOf<{ id: string }>(repeated).id === job.id, { jobId: job.id });

  const unauthorized = await request('/v1/analyze', { payload: input, headers: { authorization: '' }, expected: 401 });
  const badOrigin = await request('/health', { headers: { origin: 'https://attacker.invalid' }, expected: 403 });
  const preflight = await request('/v1/jobs', { method: 'OPTIONS', headers: { origin: environment.allowedOrigin, 'access-control-request-method': 'POST' }, expected: 204 });
  gate('token/Origin/CORS', unauthorized.status === 401 && badOrigin.status === 403 && preflight.status === 204, { unauthorized: unauthorized.status, badOrigin: badOrigin.status, preflight: preflight.status });

  await finding('D1-A01', async () => {
    const before = telemetryFiles().length;
    const report = telemetryFixture();
    report.os = { platform: 'windows', osEnv: 'linux_headless', displayAttached: true, driverModel: 'tcc' };
    const response = await request('/v1/telemetry/import', { payload: { content: JSON.stringify(report), expectedGpuId: input.gpu.id } });
    assert(response.status === 422 && errorCode(response) === 'TELEMETRY_OS_INVALID', `expected 422 TELEMETRY_OS_INVALID, got ${response.status} ${errorCode(response)}`);
    assert(telemetryFiles().length === before, 'invalid TCC telemetry was persisted');
    return { httpStatus: response.status, code: errorCode(response), persisted: false };
  });

  await finding('D1-A02', async () => {
    const before = telemetryFiles().length;
    const reports = [
      { ...telemetryFixture(), torch: { ...telemetryFixture().torch, cudaAvailable: false } },
      { ...telemetryFixture(), samples: [{ ...telemetryFixture().samples[0], deviceFreeGib: 1_000_000 }] },
      { ...telemetryFixture(), samples: [{ ...telemetryFixture().samples[0], maxReservedGib: 9 }] },
    ];
    for (const report of reports) {
      const response = await request('/v1/telemetry/import', { payload: { content: JSON.stringify(report), expectedGpuId: input.gpu.id } });
      assert(response.status === 422 && errorCode(response) === 'TELEMETRY_VALUE_INVALID', `expected 422 TELEMETRY_VALUE_INVALID, got ${response.status} ${errorCode(response)}`);
    }
    assert(telemetryFiles().length === before, 'invalid telemetry was persisted');
    return { rejected: reports.length, persisted: false };
  });

  await finding('D1-A03', async () => {
    const snapshotPath = path.join(environment.config.home, 'jobs', `${job.id}.json`);
    const auditPath = path.join(environment.config.home, 'jobs', `${job.id}.audit.jsonl`);
    const originalSnapshot = readFileSync(snapshotPath, 'utf8');
    const originalAudit = readFileSync(auditPath, 'utf8');
    const tampered = JSON.parse(originalSnapshot) as Record<string, unknown>;
    tampered.coreVersion = 'tampered-version';
    tampered.coreSha256 = { ...(tampered.coreSha256 as Record<string, string>), types: '0'.repeat(64) };
    writeFileSync(snapshotPath, JSON.stringify(tampered));
    const tamperedRead = await request(`/v1/jobs/${job.id}`);
    assert(tamperedRead.status === 500 && errorCode(tamperedRead) === 'STORAGE_CORRUPT', `tampered metadata returned ${tamperedRead.status}`);
    const tamperedReplay = await request('/v1/jobs', { payload: draft });
    assert(tamperedReplay.status === 500 && errorCode(tamperedReplay) === 'STORAGE_CORRUPT', `tampered replay returned ${tamperedReplay.status}`);
    writeFileSync(snapshotPath, originalSnapshot);
    writeFileSync(auditPath, '{not-json\n');
    const corruptAudit = await request(`/v1/jobs/${job.id}`);
    assert(corruptAudit.status === 500 && errorCode(corruptAudit) === 'STORAGE_CORRUPT', `corrupt audit returned ${corruptAudit.status}`);
    writeFileSync(auditPath, originalAudit);
    return { metadataRead: 500, metadataReplay: 500, corruptAuditRead: 500 };
  });

  await finding('D1-A04', () => {
    const calls: Array<{ command: string; args: string[]; options: { shell: false; stdio: 'ignore' } }> = [];
    const child = { on: () => undefined } as unknown as ChildProcess;
    const terminator = createProcessTerminator('win32', (command, args, options) => {
      calls.push({ command, args, options });
      return child;
    });
    terminator(1234);
    assert(calls.length === 1 && calls[0]?.command === 'taskkill', 'taskkill was not invoked');
    assert(JSON.stringify(calls[0]?.args) === JSON.stringify(['/PID', '1234', '/T', '/F']), 'taskkill argv mismatch');
    assert(calls[0]?.options.shell === false, 'taskkill shell was not false');
    return { command: calls[0]?.command, args: calls[0]?.args, shell: calls[0]?.options.shell, windowsRealExecution: 'PENDING' };
  });

  await finding('D1-A05', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'vram-r1-path-'));
    try {
      const configured = 'C:\\Program Files\\Python 311\\运行时\\python.exe';
      const config = loadConfig({ VRAM_SURGEON_HOME: path.join(root, 'home'), VRAM_SURGEON_TOKEN: environment.config.token, VRAM_SURGEON_PROBE_PYTHON: configured });
      assert(config.probePython === configured, 'space/Unicode path was not preserved');
      let rejected = false;
      try { loadConfig({ VRAM_SURGEON_HOME: path.join(root, 'home2'), VRAM_SURGEON_TOKEN: environment.config.token, VRAM_SURGEON_PROBE_PYTHON: 'python\nmalicious' }); } catch (error) { rejected = (error as Error).message === 'PROBE_PYTHON_INVALID'; }
      assert(rejected, 'control-character path was not rejected');
      return { accepted: true, controlRejected: true };
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  await finding('D1-A06', async () => {
    const rawBody = `${JSON.stringify(input).slice(0, -1)},"extra":${'['.repeat(20_000)}0${']'.repeat(20_000)}}`;
    const response = await request('/v1/analyze', { rawBody });
    assert(response.status === 400 && errorCode(response) === 'JSON_DEPTH_EXCEEDED', `expected JSON_DEPTH_EXCEEDED, got ${response.status} ${errorCode(response)}`);
    return { httpStatus: response.status, code: errorCode(response), nestingDepth: 20_000 };
  });

  await finding('D1-A07', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'vram-r1-home-link-'));
    try {
      const link = path.join(root, 'home-link');
      symlinkSync(path.join(repositoryRoot, 'src/core'), link, 'dir');
      let code: string | undefined;
      try {
        loadConfig({
          VRAM_SURGEON_HOME: link,
          VRAM_SURGEON_TOKEN: environment.config.token,
          VRAM_SURGEON_WORKSPACE_ROOT: path.join(root, 'workspace'),
          VRAM_SURGEON_DATASET_ROOTS: path.join(root, 'datasets'),
          VRAM_SURGEON_MODEL_ROOTS: path.join(root, 'models'),
          VRAM_SURGEON_OUTPUT_ROOT: path.join(root, 'outputs'),
          VRAM_SURGEON_ARTIFACT_ROOT: path.join(root, 'artifacts'),
        });
      } catch (error) { code = (error as Error).message; }
      assert(code === 'RUNTIME_ROOT_OUTSIDE_REPOSITORY_REQUIRED', `expected repository containment error, got ${code}`);
      return { code, canonicalizedBeforeCheck: true };
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  await finding('D1-A08', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'vram-r1-outside-'));
    const second = createTestEnvironment();
    try {
      const probes = path.join(environment.config.artifactRoot, 'probes');
      rmSync(probes, { recursive: true, force: true });
      symlinkSync(outside, probes, 'dir');
      let runnerCalled = false;
      const runner: ProbeRunner = async () => { runnerCalled = true; return { stdout: '{}', stderr: '', exitCode: 0, signal: null }; };
      let probeError: string | undefined;
      try { await executeTelemetryProbe(environment.config, input.model, input.config, '.', false, runner); } catch (error) { probeError = (error as { code?: string }).code; }
      assert(probeError === 'PATH_OUTSIDE_ROOT' && !runnerCalled, 'symlinked probe directory was not rejected before runner');

      const telemetryLink = path.join(second.config.home, 'telemetry');
      symlinkSync(outside, telemetryLink, 'dir');
      const secondApp = await buildApp(second.config);
      let telemetryStatus = 0;
      let telemetryCode: string | undefined;
      try {
        const response = await secondApp.inject({ method: 'POST', url: '/v1/telemetry/import', headers: { authorization: second.authorization }, payload: { content: JSON.stringify(telemetryFixture()) } });
        telemetryStatus = response.statusCode;
        telemetryCode = (response.json() as { error?: { code?: string } }).error?.code;
      } finally { await secondApp.close(); }
      assert(telemetryStatus === 400 && telemetryCode === 'PATH_OUTSIDE_ROOT', `telemetry symlink returned ${telemetryStatus} ${telemetryCode}`);
      rmSync(telemetryLink);

      const jobsLink = path.join(second.config.home, 'jobs');
      symlinkSync(outside, jobsLink, 'dir');
      const jobContent = '{"text":"sample"}\n';
      writeFileSync(path.join(second.config.datasetRoots[0] ?? '', 'data.jsonl'), jobContent);
      const jobBytes = Buffer.byteLength(jobContent);
      let jobError: string | undefined;
      try {
        createDraftJob(second.config, { ...draft, idempotencyKey: 'r1-symlink-job-key', dataset: { ...draft.dataset, allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: jobBytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(jobBytes / 4) } } }, 'actor', 'request');
      } catch (error) { jobError = (error as { code?: string }).code; }
      assert(jobError === 'PATH_OUTSIDE_ROOT', `jobs symlink returned ${jobError}`);
      return { probe: probeError, telemetry: telemetryCode, jobs: jobError };
    } finally {
      rmSync(second.root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  await finding('D1-A09', async () => {
    const before = telemetryFiles().length;
    for (const step of [0, 1]) {
      const report = telemetryFixture();
      report.samples[0].allocatedGib = 1.2 + step;
      const response = await request('/v1/telemetry/import', { payload: { content: JSON.stringify(report), expectedGpuId: input.gpu.id }, headers: { 'x-request-id': 'repeated-r1-request-id' }, expected: 200 });
      assert(response.status === 200, 'valid repeated import failed');
    }
    const after = telemetryFiles();
    assert(after.length === before + 2, `expected two new telemetry files, got ${after.length - before}`);
    assert(!after.includes('repeated-r1-request-id.json'), 'client request ID is still a storage key');
    return { before, after: after.length, clientRequestIdUsedAsFilename: false };
  });

  await finding('D1-A10', async () => {
    const mirror = 'https://hf-mirror.com/owner/repo/resolve/main/config.json';
    const urls: string[] = [];
    const mirrorFetch = async (url: string): Promise<Response> => {
      urls.push(url);
      return urls.length === 1 ? new Response(null, { status: 302, headers: { location: mirror } }) : Response.json(hfConfig());
    };
    let disabledCode: string | undefined;
    try { await fetchPublicModelConfig('owner/repo', mirrorFetch, false); } catch (error) { disabledCode = (error as Error).message; }
    assert(disabledCode === 'HF_REPO_INVALID' && urls.length === 1, 'mirror was followed without opt-in');
    urls.length = 0;
    const enabled = await fetchPublicModelConfig('owner/repo', mirrorFetch, true);
    assert(enabled.hidden_size === hfConfig().hidden_size && urls.length === 2, 'explicit mirror opt-in failed');
    let oversizedCode: string | undefined;
    try { await fetchPublicModelConfig('owner/repo', async () => new Response(new Uint8Array(1024 * 1024 + 1), { status: 200 }), false); } catch (error) { oversizedCode = (error as Error).message; }
    assert(oversizedCode === 'NETWORK_FAILED', 'oversized streamed response was not rejected');
    let crossHostCode: string | undefined;
    try { await safeModelFetch(async () => new Response(null, { status: 302, headers: { location: 'https://example.com/private' } }))('https://huggingface.co/owner/repo/config.json', {}); } catch (error) { crossHostCode = (error as Error).message; }
    assert(crossHostCode === 'HF_REPO_INVALID', 'cross-host redirect was not rejected');
    return { mirrorDefault: disabledCode, mirrorOptInRequests: urls.length, oversized: oversizedCode, crossHost: crossHostCode };
  });

  await finding('D1-A11', async () => {
    const paths = openApi.paths as Record<string, Record<string, Record<string, unknown>>>;
    for (const route of ['/v1/analyze', '/v1/models/parse', '/v1/telemetry/import', '/v1/telemetry/probe', '/v1/datasets/scan', '/v1/datasets/allocate', '/v1/artifacts/preview', '/v1/jobs', '/v1/jobs/{id}']) {
      const operation = route === '/v1/jobs/{id}' ? paths[route]?.get : paths[route]?.post;
      const responses = operation?.responses as Record<string, Record<string, unknown>>;
      const content = responses?.['200']?.content as Record<string, Record<string, unknown>>;
      const schema = content?.['application/json']?.schema as { properties?: Record<string, unknown> };
      const data = schema?.properties?.data as { type?: string; properties?: Record<string, unknown> };
      assert(data?.type === 'object' && Object.keys(data.properties ?? {}).length > 0, `missing concrete data schema for ${route}`);
    }
    return { routesWithConcreteDataSchema: 9 };
  });

  await finding('D1-A12', async () => {
    const backendPackage = JSON.parse(readFileSync(path.join(repositoryRoot, 'backend/package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const zodPackage = JSON.parse(readFileSync(path.join(repositoryRoot, 'backend/node_modules/zod/package.json'), 'utf8')) as { version?: string };
    const vitestPackage = JSON.parse(readFileSync(path.join(repositoryRoot, 'backend/node_modules/vitest/package.json'), 'utf8')) as { version?: string };
    assert(zodPackage.version === '4.6.7' && vitestPackage.version === '5.1.2', `unexpected versions zod=${zodPackage.version} vitest=${vitestPackage.version}`);
    const response = await request('/v1/jobs', { payload: { ...draft, idempotencyKey: 'r1-oversized-allocation', dataset: { ...draft.dataset, allocation: Array.from({ length: 100_001 }, () => 'train') } } });
    assert(response.status === 400, `100001 allocation entries returned ${response.status}`);
    return { zod: zodPackage.version, vitest: vitestPackage.version, declaredZod: backendPackage.dependencies?.zod, oversizedAllocationStatus: response.status };
  });

  await finding('D1-A13', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'vram-r1-fsync-'));
    const target = path.join(root, 'snapshot.json');
    const descriptors = new Map<number, string>();
    const syncedPaths: string[] = [];
    const originalOpen = fs.openSync;
    const originalFsync = fs.fsyncSync;
    const mutableFs = fs as unknown as { openSync: typeof fs.openSync; fsyncSync: typeof fs.fsyncSync };
    mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
      const descriptor = originalOpen(...args);
      descriptors.set(descriptor, String(args[0]));
      return descriptor;
    }) as typeof fs.openSync;
    mutableFs.fsyncSync = ((descriptor: number) => {
      const filePath = descriptors.get(descriptor);
      if (filePath !== undefined) syncedPaths.push(filePath);
      originalFsync(descriptor);
    }) as typeof fs.fsyncSync;
    syncBuiltinESMExports();
    try {
      const { atomicWriteSync } = await import('../../../backend/src/storage/atomicWrite.js');
      atomicWriteSync(target, '{"version":1}');
      createDraftJob(environment.config, { ...draft, idempotencyKey: 'r1-fsync-job-key' }, 'actor', 'request-fsync');
      assert(syncedPaths.some((filePath) => path.dirname(filePath) === root && path.basename(filePath).startsWith('.snapshot.json.') && path.basename(filePath).endsWith('.tmp')), 'temporary/file fsync not observed');
      assert(syncedPaths.includes(root), 'atomic rename parent directory fsync not observed');
      assert(syncedPaths.includes(path.join(environment.config.home, 'jobs')), 'jobs directory fsync not observed');
      return { fileFsync: true, renameParentFsync: true, jobsDirectoryFsync: true, observedFsyncCount: syncedPaths.length };
    } finally {
      mutableFs.openSync = originalOpen;
      mutableFs.fsyncSync = originalFsync;
      syncBuiltinESMExports();
      rmSync(root, { recursive: true, force: true });
    }
  });

  gate('All original findings closed', findings.length === 13 && findings.every((entry) => entry.status === 'CLOSED'), { findingCount: findings.length, closed: findings.filter((entry) => entry.status === 'CLOSED').length });
} catch (error) {
  gate('Audit execution completed', false, { error: (error as Error).message });
  process.exitCode = 1;
} finally {
  await app.close();
  rmSync(environment.root, { recursive: true, force: true });
  const summary = {
    auditedAtUtc: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    realHttp: true,
    temporaryStorage: true,
    gates,
    findings,
  };
  writeFileSync(path.join(evidenceDirectory, 'audit-results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`D1-R1 gates: ${gates.filter((entry) => entry.ok === true).length}/${gates.length} passed; findings CLOSED: ${findings.filter((entry) => entry.status === 'CLOSED').length}/${findings.length}.\n`);
}
