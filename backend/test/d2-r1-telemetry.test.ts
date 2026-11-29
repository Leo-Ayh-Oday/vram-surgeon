import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import type { JobView } from '../src/orchestration/jobStore.js';
import { analysisInput, createTestEnvironment, telemetryFixture, type TestEnvironment } from './fixtures.js';

const environments: TestEnvironment[] = [];

function setup(scriptContent: string, timeoutMs?: number) {
  const env = createTestEnvironment();
  environments.push(env);
  writeFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl'), '{"text":"sample"}\n');
  writeFileSync(path.join(env.config.workspaceRoot, 'telemetry.py'), scriptContent);
  const bytes = readFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl')).byteLength;
  const payload = {
    ...analysisInput(),
    execution: { kind: 'process-smoke', script: 'telemetry.py', args: [], ...(timeoutMs === undefined ? {} : { timeoutMs }) },
    dataset: { scanRoot: 'dataset', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) } },
    idempotencyKey: 'd2-r1-telemetry-key',
  };
  return { env, payload };
}

async function waitForStatus(app: Awaited<ReturnType<typeof buildApp>>, env: TestEnvironment, id: string, status: JobView['status']): Promise<JobView> {
  let latest: JobView | undefined;
  await vi.waitFor(async () => {
    const response = await app.inject({ method: 'GET', url: `/v1/jobs/${id}`, headers: { authorization: env.authorization } });
    expect(response.statusCode, response.payload).toBe(200);
    latest = response.json().data as JobView;
    expect(latest.status).toBe(status);
  }, { timeout: 5000, interval: 20 });
  if (latest === undefined) throw new Error('Missing job');
  return latest;
}

function telemetryLine(): string {
  return `VRAM_SURGEON_TELEMETRY=${JSON.stringify(telemetryFixture())}`;
}

afterEach(() => {
  for (const env of environments.splice(0)) rmSync(env.root, { recursive: true, force: true });
});

describe('D2-R1 telemetry independent of process outcome', () => {
  it('persists valid telemetry from a real process that exits with code 7', async () => {
    const { env, payload } = setup(`print(${JSON.stringify(telemetryLine())}, flush=True)\nraise SystemExit(7)\n`);
    const app = await buildApp(env.config);
    try {
      const created = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: env.authorization }, payload });
      const id = created.json().data.id as string;
      await app.inject({ method: 'POST', url: `/v1/jobs/${id}/start`, headers: { authorization: env.authorization } });
      const failed = await waitForStatus(app, env, id, 'failed');
      expect(failed.attempts[0]).toMatchObject({ exitCode: 7, reasonCode: 'TRAINING_EXIT_NONZERO', telemetry: { status: 'validated', peakReservedGib: 3.8 } });
      const directory = path.join(env.config.artifactRoot, 'jobs', id, 'attempts', failed.attempts[0]?.directoryName ?? '');
      expect(existsSync(path.join(directory, 'telemetry.json'))).toBe(true);
      expect(JSON.parse(readFileSync(path.join(directory, 'telemetry.json'), 'utf8'))).toEqual(telemetryFixture());
    } finally { await app.close(); }
  });

  it('persists valid telemetry from a real process terminated by timeout', async () => {
    const { env, payload } = setup(`print(${JSON.stringify(telemetryLine())}, flush=True)\nimport time\ntime.sleep(30)\n`, 100);
    const app = await buildApp(env.config);
    try {
      const created = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: env.authorization }, payload });
      const id = created.json().data.id as string;
      await app.inject({ method: 'POST', url: `/v1/jobs/${id}/start`, headers: { authorization: env.authorization } });
      const failed = await waitForStatus(app, env, id, 'failed');
      expect(failed.attempts[0]).toMatchObject({ reasonCode: 'TRAINING_TIMEOUT', telemetry: { status: 'validated', peakReservedGib: 3.8 } });
      const directory = path.join(env.config.artifactRoot, 'jobs', id, 'attempts', failed.attempts[0]?.directoryName ?? '');
      expect(existsSync(path.join(directory, 'telemetry.json'))).toBe(true);
    } finally { await app.close(); }
  });

  it('persists valid telemetry from a real process terminated by cancellation', async () => {
    const { env, payload } = setup(`print(${JSON.stringify(telemetryLine())}, flush=True)\nimport time\ntime.sleep(30)\n`);
    const app = await buildApp(env.config);
    try {
      const created = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: env.authorization }, payload });
      const id = created.json().data.id as string;
      await app.inject({ method: 'POST', url: `/v1/jobs/${id}/start`, headers: { authorization: env.authorization } });
      const running = await waitForStatus(app, env, id, 'running');
      const directory = path.join(env.config.artifactRoot, 'jobs', id, 'attempts', running.attempts[0]?.directoryName ?? '');
      await vi.waitFor(() => expect(readFileSync(path.join(directory, 'stdout.log'), 'utf8')).toContain('VRAM_SURGEON_TELEMETRY='));
      await app.inject({ method: 'POST', url: `/v1/jobs/${id}/cancel`, headers: { authorization: env.authorization } });
      const cancelled = await waitForStatus(app, env, id, 'cancelled');
      expect(cancelled.attempts[0]).toMatchObject({ reasonCode: 'CANCELLED', telemetry: { status: 'validated', peakReservedGib: 3.8 } });
      expect(existsSync(path.join(directory, 'telemetry.json'))).toBe(true);
    } finally { await app.close(); }
  });

  it('records validation-failed metadata without marking malformed telemetry validated', async () => {
    const { env, payload } = setup("print('VRAM_SURGEON_TELEMETRY={bad', flush=True)\n");
    const app = await buildApp(env.config);
    try {
      const created = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: env.authorization }, payload });
      const id = created.json().data.id as string;
      await app.inject({ method: 'POST', url: `/v1/jobs/${id}/start`, headers: { authorization: env.authorization } });
      const failed = await waitForStatus(app, env, id, 'failed');
      expect(failed.attempts[0]?.telemetry).toMatchObject({ status: 'validation-failed', failureCode: 'TELEMETRY_INVALID', peakReservedGib: null });
      const directory = path.join(env.config.artifactRoot, 'jobs', id, 'attempts', failed.attempts[0]?.directoryName ?? '');
      expect(existsSync(path.join(directory, 'telemetry-error.json'))).toBe(true);
      expect(existsSync(path.join(directory, 'telemetry.json'))).toBe(false);
    } finally { await app.close(); }
  });
});
