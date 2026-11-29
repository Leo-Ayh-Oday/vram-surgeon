import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analysisInput, createTestEnvironment, type TestEnvironment } from './fixtures.js';
import type { JobView } from '../src/orchestration/jobStore.js';

const roots: string[] = [];
const servers: ChildProcess[] = [];
const processGroups: number[] = [];

interface RunningServer {
  child: ChildProcess;
  base: string;
  log: () => string;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Missing port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

async function startServer(env: TestEnvironment): Promise<RunningServer> {
  const port = await freePort();
  const entry = process.env.VRAM_SURGEON_TEST_COMPILED === 'true' ? ['dist/server.js'] : ['--import', 'tsx', 'src/server.ts'];
  const child = spawn(process.execPath, entry, {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {
      ...process.env,
      HOST: '127.0.0.1', PORT: String(port),
      VRAM_SURGEON_HOME: env.config.home,
      VRAM_SURGEON_DATASET_ROOTS: env.config.datasetRoots.join(path.delimiter),
      VRAM_SURGEON_MODEL_ROOTS: env.config.modelRoots.join(path.delimiter),
      VRAM_SURGEON_WORKSPACE_ROOT: env.config.workspaceRoot,
      VRAM_SURGEON_OUTPUT_ROOT: env.config.outputRoot,
      VRAM_SURGEON_ARTIFACT_ROOT: env.config.artifactRoot,
      VRAM_SURGEON_TOKEN: env.config.token,
      VRAM_SURGEON_CORS_ORIGINS: env.allowedOrigin,
      VRAM_SURGEON_HF_ALLOW_NETWORK: 'false',
      VRAM_SURGEON_TRAIN_PYTHON: process.platform === 'win32' ? 'python' : 'python3',
      VRAM_SURGEON_EVENT_BATCH_DELAY_MS: '1000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push(child);
  let log = '';
  child.stdout.on('data', (chunk: Buffer) => { log += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { log += chunk.toString(); });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited during startup: ${log}`);
    try { if ((await fetch(`${base}/health`)).ok) return { child, base, log: () => log }; } catch { /* wait for listener */ }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Server startup timeout: ${log}`);
}

async function api(server: RunningServer, env: TestEnvironment, endpoint: string, payload?: unknown): Promise<Response> {
  return fetch(`${server.base}${endpoint}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${env.config.token}`, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
}

async function createJob(server: RunningServer, env: TestEnvironment): Promise<string> {
  const bytes = readFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl')).byteLength;
  const response = await api(server, env, '/v1/jobs', {
    ...analysisInput(),
    execution: { kind: 'process-smoke', script: 'event-crash.py', args: [] },
    dataset: { scanRoot: 'dataset', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) } },
    idempotencyKey: 'd2-r2-event-crash-key',
  });
  expect(response.status).toBe(200);
  return (await response.json() as { data: { id: string } }).data.id;
}

async function waitStatus(server: RunningServer, env: TestEnvironment, id: string, status: JobView['status']): Promise<JobView> {
  let latest: JobView | undefined;
  await vi.waitFor(async () => {
    const response = await api(server, env, `/v1/jobs/${id}`);
    expect(response.status).toBe(200);
    latest = (await response.json() as { data: JobView }).data;
    expect(latest.status).toBe(status);
  }, { timeout: 10_000, interval: 25 });
  if (latest === undefined) throw new Error('Missing job');
  return latest;
}

function eventIds(text: string): number[] {
  return [...text.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
}

function expectContiguous(ids: number[], first: number): void {
  expect(ids.length).toBeGreaterThan(0);
  expect(ids[0]).toBe(first);
  ids.forEach((id, index) => expect(id).toBe(first + index));
}

async function readSse(server: RunningServer, env: TestEnvironment, id: string, lastEventId: number, predicate: (text: string) => boolean): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  timeout.unref();
  try {
    const response = await fetch(`${server.base}/v1/jobs/${id}/events`, {
      headers: { authorization: `Bearer ${env.config.token}`, 'last-event-id': String(lastEventId) }, signal: controller.signal,
    });
    expect(response.status).toBe(200);
    if (response.body === null) throw new Error('Missing SSE body');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!predicate(text)) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    await reader.cancel();
    return text;
  } finally { clearTimeout(timeout); }
}

afterEach(() => {
  for (const server of servers.splice(0)) if (server.exitCode === null) server.kill('SIGKILL');
  for (const pid of processGroups.splice(0)) {
    try { process.kill(-pid, 'SIGKILL'); } catch { /* already exited */ }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('D2-R2 durable live event sequence', () => {
  it('SIGKILLs after a live event is received and reconnects with the same Last-Event-ID without loss or reuse', async () => {
    const env = createTestEnvironment();
    roots.push(env.root);
    writeFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl'), '{"text":"sample"}\n');
    writeFileSync(path.join(env.config.workspaceRoot, 'event-crash.py'), "import os,pathlib,time\npathlib.Path('parent.pid').write_text(str(os.getpid()))\nprint('PROCESS_SMOKE_LIVE_DURABLE', flush=True)\ntime.sleep(120)\n");
    const first = await startServer(env);
    const id = await createJob(first, env);
    expect((await api(first, env, `/v1/jobs/${id}/start`, {})).status).toBe(200);
    const initialStream = await readSse(first, env, id, 0, (text) => text.includes('PROCESS_SMOKE_LIVE_DURABLE'));
    const deliveredIds = eventIds(initialStream);
    const deliveredSequence = deliveredIds.at(-1);
    if (deliveredSequence === undefined || !initialStream.includes('PROCESS_SMOKE_LIVE_DURABLE')) throw new Error('Live event was not delivered');
    const metaPath = path.join(env.config.home, 'events', `${id}.meta.json`);
    expect(existsSync(metaPath)).toBe(true);
    expect(JSON.parse(readFileSync(metaPath, 'utf8')) as { lastSequence: number }).toMatchObject({ lastSequence: deliveredSequence });

    const exited = new Promise<void>((resolve) => first.child.once('exit', () => resolve()));
    first.child.kill('SIGKILL');
    await exited;

    const second = await startServer(env);
    const recovered = await waitStatus(second, env, id, 'failed');
    expect(recovered.attempts[0]?.reasonCode).toBe('PROCESS_LOST');
    const recoveredStream = await readSse(second, env, id, deliveredSequence, (text) => text.includes('"status":"failed"') && text.includes('RECOVERY_INTERRUPTED'));
    const recoveredIds = eventIds(recoveredStream);
    expectContiguous(recoveredIds, deliveredSequence + 1);
    const lastRecoverySequence = recoveredIds.at(-1);
    if (lastRecoverySequence === undefined) throw new Error('Missing recovery event');

    writeFileSync(path.join(env.config.workspaceRoot, 'event-crash.py'), "print('PROCESS_SMOKE_RETRY_AFTER_EVENT_CRASH', flush=True)\n");
    expect((await api(second, env, `/v1/jobs/${id}/retry`, { idempotencyKey: 'd2-r2-event-retry' })).status).toBe(200);
    const retryStream = await readSse(second, env, id, lastRecoverySequence, (text) => text.includes('"status":"succeeded"'));
    const retryIds = eventIds(retryStream);
    expectContiguous(retryIds, lastRecoverySequence + 1);
    await waitStatus(second, env, id, 'succeeded');
    const finalState = JSON.parse(readFileSync(metaPath, 'utf8')) as { lastSequence: number };
    expect(finalState.lastSequence).toBe(retryIds.at(-1));
    if (process.env.VRAM_SURGEON_TEST_COMPILED === 'true') console.log(JSON.stringify({ check: 'durable-live-event-sigkill-reconnect', deliveredSequence, recoveryIds: recoveredIds, retryIds, finalLastSequence: finalState.lastSequence, cursorError: false, sequenceReused: false, sequenceSkipped: false }));

    const stopped = new Promise<void>((resolve) => second.child.once('exit', () => resolve()));
    second.child.kill('SIGTERM');
    await stopped;
  }, 30_000);
});
