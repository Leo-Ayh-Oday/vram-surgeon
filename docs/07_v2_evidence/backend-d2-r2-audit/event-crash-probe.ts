import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analysisInput, createTestEnvironment, TEST_TOKEN } from '../../../backend/test/fixtures.js';
import { EventBus } from '../../../backend/src/orchestration/events.js';
import { EventStore } from '../../../backend/src/orchestration/eventStore.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const roots: string[] = [];
const servers: ChildProcess[] = [];
const groups: number[] = [];
const token = 'r2-audit-token-0123456789-abcdefghijklmnop';
const results: Array<Record<string, unknown>> = [];
function record(name: string, ok: boolean, details: Record<string, unknown> = {}) {
  results.push({ name, ok, ...details });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(details)}`);
}
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}
function environment() {
  const root = mkdtempSync(path.join(tmpdir(), 'vram-d2-r2-audit-'));
  roots.push(root);
  for (const dir of ['home', 'datasets', 'models', 'workspace', 'outputs', 'artifacts']) mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, 'datasets/data.jsonl'), '{"text":"sample"}\n');
  return root;
}
function spawnServer(root: string, port: number) {
  const child = spawn(process.execPath, [path.join(repo, 'backend/dist/server.js')], {
    cwd: repo,
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(port), VRAM_SURGEON_TOKEN: token,
      VRAM_SURGEON_HOME: path.join(root, 'home'), VRAM_SURGEON_DATASET_ROOTS: path.join(root, 'datasets'),
      VRAM_SURGEON_MODEL_ROOTS: path.join(root, 'models'), VRAM_SURGEON_WORKSPACE_ROOT: path.join(root, 'workspace'),
      VRAM_SURGEON_OUTPUT_ROOT: path.join(root, 'outputs'), VRAM_SURGEON_ARTIFACT_ROOT: path.join(root, 'artifacts'),
      VRAM_SURGEON_CORS_ORIGINS: 'http://127.0.0.1:4173', VRAM_SURGEON_HF_ALLOW_NETWORK: 'false',
      VRAM_SURGEON_TRAIN_PYTHON: process.platform === 'win32' ? 'python' : 'python3',
      VRAM_SURGEON_EVENT_BATCH_DELAY_MS: '1000', VRAM_SURGEON_PROCESS_RECOVERY_TIMEOUT_MS: '5000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push(child);
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk.toString(); });
  child.stderr.on('data', (chunk) => { log += chunk.toString(); });
  return { child, base: `http://127.0.0.1:${port}`, log: () => log };
}
async function waitHealthy(server: ReturnType<typeof spawnServer>) {
  for (let i = 0; i < 240; i += 1) {
    if (server.child.exitCode !== null) throw new Error(`server exited: ${server.log()}`);
    try { if ((await fetch(`${server.base}/health`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`server timeout: ${server.log()}`);
}
async function api(base: string, route: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: response.status, json, text };
}
function jobInput(root: string, key: string) {
  const bytes = readFileSync(path.join(root, 'datasets/data.jsonl')).byteLength;
  return {
    ...analysisInput(),
    dataset: { scanRoot: 'dataset', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) } },
    execution: { kind: 'process-smoke', script: 'event-crash.py', args: [] }, idempotencyKey: key,
  };
}
async function createJob(base: string, root: string) {
  const response = await api(base, '/v1/jobs', 'POST', jobInput(root, 'r2-independent-event-crash'));
  if (response.status !== 200) throw new Error(response.text);
  return response.json.data;
}
async function waitStatus(base: string, id: string, accepted: string[]) {
  let latest: any;
  for (let i = 0; i < 400; i += 1) {
    const response = await api(base, `/v1/jobs/${id}`);
    if (response.status !== 200) throw new Error(response.text);
    latest = response.json.data;
    if (accepted.includes(latest.status)) return latest;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`status timeout ${JSON.stringify(latest)}`);
}
function ids(text: string): number[] {
  return [...text.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
}
function contiguous(values: number[], first: number): boolean {
  return values.length > 0 && values.every((value, index) => value === first + index);
}
async function readSse(base: string, id: string, cursor: number, predicate: (text: string) => boolean) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  timer.unref();
  try {
    const response = await fetch(`${base}/v1/jobs/${id}/events`, { headers: { authorization: `Bearer ${token}`, 'last-event-id': String(cursor) }, signal: controller.signal });
    if (response.status !== 200 || response.body === null) throw new Error(`SSE ${response.status}`);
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
  } finally { clearTimeout(timer); }
}
function killGroup(pid: number) {
  try { process.kill(-pid, 'SIGKILL'); } catch {}
}
async function stop(server: ReturnType<typeof spawnServer>) {
  if (server.child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => server.child.once('exit', () => resolve()));
  server.child.kill('SIGTERM');
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (server.child.exitCode === null) server.child.kill('SIGKILL');
}

const directEnv = createTestEnvironment();
roots.push(directEnv.root);
const directConfig = { ...directEnv.config, eventBatchMaxEvents: 512, eventBatchDelayMs: 1000 };
const directJobId = '44444444-4444-4444-8444-444444444444';
const published: number[] = [];
const metaAtPublish: number[] = [];
const directBus = {
  publish: (_jobId: string, event: { sequence: number }) => {
    published.push(event.sequence);
    const meta = JSON.parse(readFileSync(path.join(directConfig.home, 'events', `${directJobId}.meta.json`), 'utf8')) as { lastSequence: number };
    metaAtPublish.push(meta.lastSequence);
  },
} as unknown as EventBus;
const directStore = new EventStore(directConfig, directBus);
const input = { type: 'log' as const, atUtc: new Date().toISOString(), requestId: 'r2-direct-audit-0001', attemptNumber: 1, stream: 'stdout' as const, message: 'durable-before-publish' };
directStore.appendLog(directJobId, input);
const beforeFlush = { published: [...published], metaExists: existsSync(path.join(directConfig.home, 'events', `${directJobId}.meta.json`)) };
directStore.flush(directJobId);
const afterFlush = { published: [...published], metaAtPublish: [...metaAtPublish], metaLastSequence: (JSON.parse(readFileSync(path.join(directConfig.home, 'events', `${directJobId}.meta.json`), 'utf8')) as { lastSequence: number }).lastSequence };
record('publish-only-after-durable-flush', beforeFlush.published.length === 0 && !beforeFlush.metaExists && afterFlush.published[0] === 1 && afterFlush.metaAtPublish[0] === 1 && afterFlush.metaLastSequence === 1, { beforeFlush, afterFlush });
directStore.appendLog(directJobId, { ...input, message: 'unpublished-batch-loss' });
const unpublishedPublished = published.length;
const restartedBeforeFlush = new EventStore(directConfig, { publish: () => undefined } as unknown as EventBus);
await restartedBeforeFlush.initialize();
const restartedLast = restartedBeforeFlush.state(directJobId).lastSequence;
let unpublishedCursorError = '';
try { await restartedBeforeFlush.readReplayPage(directJobId, 2, 1024); } catch (error) { unpublishedCursorError = (error as { code?: string }).code ?? ''; }
record('unpublished-batch-not-client-referenced', unpublishedPublished === 1 && restartedLast === 1 && unpublishedCursorError === 'EVENT_CURSOR_INVALID', { publishedCount: unpublishedPublished, restartedLastSequence: restartedLast, unpublishedSequence: 2, unpublishedCursorError, note: 'sequence 2 was never published; only an invalid client cursor can reference it' });
directStore.flush(directJobId);
directStore.close();

const root = environment();
writeFileSync(path.join(root, 'workspace/event-crash.py'), "import os,pathlib,time\npathlib.Path('parent.pid').write_text(str(os.getpid()))\nprint('R2_INDEPENDENT_LIVE_DURABLE', flush=True)\ntime.sleep(120)\n");
const first = spawnServer(root, await freePort());
await waitHealthy(first);
const job = await createJob(first.base, root);
const started = await api(first.base, `/v1/jobs/${job.id}/start`, 'POST');
if (started.status !== 200) throw new Error(started.text);
const initialText = await readSse(first.base, job.id, 0, (text) => text.includes('R2_INDEPENDENT_LIVE_DURABLE'));
const initialIds = ids(initialText);
const deliveredSequence = initialIds.at(-1);
if (deliveredSequence === undefined) throw new Error('live sequence missing');
const metaPath = path.join(root, 'home/events', `${job.id}.meta.json`);
const metaAtDelivery = JSON.parse(readFileSync(metaPath, 'utf8')) as { lastSequence: number };
const oldDir = path.join(root, 'artifacts/jobs', job.id, 'attempts', (await waitStatus(first.base, job.id, ['running'])).attempts[0].directoryName);
for (let i = 0; i < 100 && !existsSync(path.join(oldDir, 'parent.pid')); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
const oldParent = Number(readFileSync(path.join(oldDir, 'parent.pid'), 'utf8'));
groups.push(oldParent);
const firstExited = new Promise<void>((resolve) => first.child.once('exit', () => resolve()));
first.child.kill('SIGKILL');
await firstExited;
const second = spawnServer(root, await freePort());
await waitHealthy(second);
const recovered = await waitStatus(second.base, job.id, ['failed']);
const recoveredText = await readSse(second.base, job.id, deliveredSequence, (text) => text.includes('RECOVERY_INTERRUPTED'));
const recoveredIds = ids(recoveredText);
const lastRecovery = recoveredIds.at(-1);
if (lastRecovery === undefined) throw new Error('recovery sequence missing');
writeFileSync(path.join(root, 'workspace/event-crash.py'), "print('R2_INDEPENDENT_RETRY_AFTER_CRASH', flush=True)\n");
const retry = await api(second.base, `/v1/jobs/${job.id}/retry`, 'POST', { idempotencyKey: 'r2-independent-retry-key' });
if (retry.status !== 200) throw new Error(retry.text);
const retryText = await readSse(second.base, job.id, lastRecovery, (text) => text.includes('"status":"succeeded"'));
const retryIds = ids(retryText);
const finalMeta = JSON.parse(readFileSync(metaPath, 'utf8')) as { lastSequence: number };
const sequenceOk = deliveredSequence === 5 && contiguous(recoveredIds, 6) && contiguous(retryIds, 7) && retryIds.at(-1) === 11 && finalMeta.lastSequence === 11;
record('real-live-sigkill-last-event-id-reconnect', sequenceOk && recovered.attempts[0].reasonCode === 'PROCESS_LOST', { deliveredSequence, metaLastSequenceAtDelivery: metaAtDelivery.lastSequence, recoveryIds: recoveredIds, retryIds, finalLastSequence: finalMeta.lastSequence, cursorError: false, sequenceReused: false, sequenceSkipped: false, recoveredReason: recovered.attempts[0].reasonCode });
await stop(second);
killGroup(oldParent);

const summary = { node: process.version, realRunner: true, fakeRunner: false, passed: results.filter((item) => item.ok).length, total: results.length, results };
writeFileSync(path.join(here, 'event-crash-probe-results.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`SUMMARY ${summary.passed}/${summary.total}`);
for (const server of servers) if (server.exitCode === null) server.kill('SIGKILL');
for (const group of groups) killGroup(group);
for (const item of roots) rmSync(item, { recursive: true, force: true });
if (summary.passed !== summary.total) process.exitCode = 1;
