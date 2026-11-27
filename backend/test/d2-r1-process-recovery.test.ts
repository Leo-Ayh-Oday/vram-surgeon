import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analysisInput, createTestEnvironment, type TestEnvironment } from './fixtures.js';
import type { JobView } from '../src/orchestration/jobStore.js';

const roots: string[] = [];
const servers: ChildProcess[] = [];
const groups: number[] = [];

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
      VRAM_SURGEON_PROCESS_RECOVERY_TIMEOUT_MS: '5000',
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

async function api(base: string, token: string, endpoint: string, payload?: unknown): Promise<Response> {
  return fetch(`${base}${endpoint}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
}

function alive(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] !== 'Z';
  } catch { return false; }
}

function killGroup(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try { process.kill(-pid, 'SIGKILL'); } catch { /* already exited */ }
}

async function waitStatus(server: RunningServer, env: TestEnvironment, id: string, status: JobView['status']): Promise<JobView> {
  let latest: JobView | undefined;
  await vi.waitFor(async () => {
    const response = await api(server.base, env.config.token, `/v1/jobs/${id}`);
    expect(response.status).toBe(200);
    latest = (await response.json() as { data: JobView }).data;
    expect(latest.status).toBe(status);
  }, { timeout: 10_000, interval: 25 });
  if (latest === undefined) throw new Error('Missing job');
  return latest;
}

async function createJob(server: RunningServer, env: TestEnvironment): Promise<string> {
  const bytes = readFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl')).byteLength;
  const response = await api(server.base, env.config.token, '/v1/jobs', {
    ...analysisInput(),
    execution: { kind: 'process-smoke', script: 'long.py', args: [] },
    dataset: { scanRoot: 'dataset', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) } },
    idempotencyKey: 'd2-r1-crash-key',
  });
  expect(response.status).toBe(200);
  return (await response.json() as { data: { id: string } }).data.id;
}

afterEach(() => {
  for (const server of servers.splice(0)) if (server.exitCode === null) server.kill('SIGKILL');
  for (const pid of groups.splice(0)) killGroup(pid);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('D2-R1 real POSIX crash recovery', () => {
  it('kills the backend, verifies and reaps the old process tree, then retries without concurrency', async () => {
    const env = createTestEnvironment();
    roots.push(env.root);
    writeFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl'), '{"text":"sample"}\n');
    writeFileSync(path.join(env.config.workspaceRoot, 'long.py'), "import os,pathlib,subprocess,sys,time\npathlib.Path('parent.pid').write_text(str(os.getpid()))\nchild=subprocess.Popen([sys.executable,'-c','import time; time.sleep(120)'])\npathlib.Path('child.pid').write_text(str(child.pid))\nprint('ready',flush=True)\ntime.sleep(120)\n");
    const first = await startServer(env);
    const id = await createJob(first, env);
    expect((await api(first.base, env.config.token, `/v1/jobs/${id}/start`, {})).status).toBe(200);
    const running = await waitStatus(first, env, id, 'running');
    const firstDirectory = path.join(env.config.artifactRoot, 'jobs', id, 'attempts', running.attempts[0]?.directoryName ?? '');
    await vi.waitFor(() => expect(existsSync(path.join(firstDirectory, 'child.pid'))).toBe(true));
    const oldParent = Number(readFileSync(path.join(firstDirectory, 'parent.pid'), 'utf8'));
    const oldChild = Number(readFileSync(path.join(firstDirectory, 'child.pid'), 'utf8'));
    groups.push(oldParent);
    expect(running.attempts[0]?.process).toMatchObject({ pid: oldParent, processGroupId: oldParent });
    expect(running.attempts[0]?.instanceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(running.attempts[0]?.startToken).toMatch(/^[0-9a-f-]{36}$/);

    const exited = new Promise<void>((resolve) => first.child.once('exit', () => resolve()));
    first.child.kill('SIGKILL');
    await exited;
    expect(alive(oldParent)).toBe(true);
    expect(alive(oldChild)).toBe(true);

    const second = await startServer(env);
    const recovered = await waitStatus(second, env, id, 'failed');
    expect(recovered.attempts[0]?.reasonCode).toBe('PROCESS_LOST');
    expect(alive(oldParent)).toBe(false);
    expect(alive(oldChild)).toBe(false);

    const retry = await api(second.base, env.config.token, `/v1/jobs/${id}/retry`, { idempotencyKey: 'd2-r1-crash-retry' });
    expect(retry.status).toBe(200);
    const retried = await waitStatus(second, env, id, 'running');
    const secondDirectory = path.join(env.config.artifactRoot, 'jobs', id, 'attempts', retried.attempts[1]?.directoryName ?? '');
    await vi.waitFor(() => expect(existsSync(path.join(secondDirectory, 'child.pid'))).toBe(true));
    const newParent = Number(readFileSync(path.join(secondDirectory, 'parent.pid'), 'utf8'));
    const newChild = Number(readFileSync(path.join(secondDirectory, 'child.pid'), 'utf8'));
    groups.push(newParent);
    expect(alive(oldParent)).toBe(false);
    expect(alive(newParent)).toBe(true);
    expect(Number(alive(oldParent)) + Number(alive(newParent))).toBe(1);
    if (process.env.VRAM_SURGEON_TEST_COMPILED === 'true') console.log(JSON.stringify({ check: 'compiled-crash-recovery', oldParent, oldChild, oldAliveAfterRecovery: alive(oldParent) || alive(oldChild), newParent, newChild, concurrentTrainingParents: Number(alive(oldParent)) + Number(alive(newParent)), recoveredReason: recovered.attempts[0]?.reasonCode }));
    expect((await api(second.base, env.config.token, `/v1/jobs/${id}/cancel`, {})).status).toBe(200);
    await waitStatus(second, env, id, 'cancelled');
    await vi.waitFor(() => expect(alive(newParent) || alive(newChild)).toBe(false));
    const stopped = new Promise<void>((resolve) => second.child.once('exit', () => resolve()));
    second.child.kill('SIGTERM');
    await stopped;
  }, 20_000);
});
