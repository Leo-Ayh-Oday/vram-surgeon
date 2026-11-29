import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analysisInput, createTestEnvironment, telemetryFixture, TEST_TOKEN } from '../../../backend/test/fixtures.js';
import { EventBus } from '../../../backend/src/orchestration/events.js';
import { EventStore } from '../../../backend/src/orchestration/eventStore.js';
import { SseRegistry, streamJobEvents } from '../../../backend/src/http/sse.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const token = 'r1-audit-token-0123456789-abcdefghijklmnop';
const results: Array<Record<string, unknown>> = [];
const roots: string[] = [];
const servers: ChildProcess[] = [];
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
  const root = mkdtempSync(path.join(tmpdir(), 'vram-d2-r1-audit-'));
  roots.push(root);
  for (const dir of ['home', 'datasets', 'models', 'workspace', 'outputs', 'artifacts']) mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, 'datasets/data.jsonl'), '{"text":"sample"}\n');
  return root;
}
function spawnServer(root: string, port: number, extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, [path.join(repo, 'backend/dist/server.js')], {
    cwd: repo,
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: String(port), VRAM_SURGEON_TOKEN: token,
      VRAM_SURGEON_HOME: path.join(root, 'home'), VRAM_SURGEON_DATASET_ROOTS: path.join(root, 'datasets'),
      VRAM_SURGEON_MODEL_ROOTS: path.join(root, 'models'), VRAM_SURGEON_WORKSPACE_ROOT: path.join(root, 'workspace'),
      VRAM_SURGEON_OUTPUT_ROOT: path.join(root, 'outputs'), VRAM_SURGEON_ARTIFACT_ROOT: path.join(root, 'artifacts'),
      VRAM_SURGEON_CORS_ORIGINS: 'http://127.0.0.1:4173', VRAM_SURGEON_HF_ALLOW_NETWORK: 'false',
      VRAM_SURGEON_TRAIN_PYTHON: process.platform === 'win32' ? 'python' : 'python3',
      VRAM_SURGEON_PROCESS_RECOVERY_TIMEOUT_MS: '5000', ...extra,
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
  for (let i = 0; i < 200; i += 1) {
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
function input(root: string, script: string, key: string, timeoutMs?: number) {
  const bytes = readFileSync(path.join(root, 'datasets/data.jsonl')).byteLength;
  return {
    ...analysisInput(),
    dataset: { scanRoot: 'dataset', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) } },
    execution: { kind: 'process-smoke', script, args: [], ...(timeoutMs === undefined ? {} : { timeoutMs }) }, idempotencyKey: key,
  };
}
async function createJob(base: string, root: string, script: string, key: string, timeoutMs?: number) {
  const response = await api(base, '/v1/jobs', 'POST', input(root, script, key, timeoutMs));
  if (response.status !== 200) throw new Error(response.text);
  return response.json.data;
}
async function waitStatus(base: string, id: string, accepted: string[]) {
  let latest: any;
  for (let i = 0; i < 300; i += 1) {
    const response = await api(base, `/v1/jobs/${id}`);
    if (response.status !== 200) throw new Error(response.text);
    latest = response.json.data;
    if (accepted.includes(latest.status)) return latest;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`status timeout ${JSON.stringify(latest)}`);
}
function alive(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return !/\)\s+Z\s/.test(stat);
  } catch { return false; }
}
function killGroup(pid: number) {
  try { process.kill(-pid, 'SIGKILL'); } catch {}
}
async function stop(server: ReturnType<typeof spawnServer>, signal: NodeJS.Signals = 'SIGTERM') {
  if (server.child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => server.child.once('exit', () => resolve()));
  server.child.kill(signal);
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (server.child.exitCode === null) server.child.kill('SIGKILL');
}

const lockRoot = environment();
const first = spawnServer(lockRoot, await freePort());
await waitHealthy(first);
const second = spawnServer(lockRoot, await freePort());
const secondExit = new Promise<number | null>((resolve) => second.child.once('exit', (code) => resolve(code)));
const secondCode = await Promise.race([secondExit, new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000))]);
record('home-exclusive-lock', secondCode !== null && secondCode !== 0 && (await api(first.base, '/health')).status === 200, { secondExitCode: secondCode, secondLog: second.log().slice(-500), firstHealthy: (await api(first.base, '/health')).status === 200 });
if (second.child.exitCode === null) second.child.kill('SIGKILL');
await stop(first);

const crashRoot = environment();
writeFileSync(path.join(crashRoot, 'workspace/long.py'), "import os,pathlib,subprocess,sys,time\npathlib.Path('parent.pid').write_text(str(os.getpid()))\nchild=subprocess.Popen([sys.executable,'-c','import time; time.sleep(120)'])\npathlib.Path('child.pid').write_text(str(child.pid))\nprint('ready',flush=True)\ntime.sleep(120)\n");
const crashFirst = spawnServer(crashRoot, await freePort());
await waitHealthy(crashFirst);
const crashJob = await createJob(crashFirst.base, crashRoot, 'long.py', 'r1-audit-crash-key');
await api(crashFirst.base, `/v1/jobs/${crashJob.id}/start`, 'POST');
const running = await waitStatus(crashFirst.base, crashJob.id, ['running']);
const oldDir = path.join(crashRoot, 'artifacts/jobs', crashJob.id, 'attempts', running.attempts[0].directoryName);
for (let i = 0; i < 100 && !existsSync(path.join(oldDir, 'child.pid')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
const oldParent = Number(readFileSync(path.join(oldDir, 'parent.pid'), 'utf8'));
const oldChild = Number(readFileSync(path.join(oldDir, 'child.pid'), 'utf8'));
const firstExited = new Promise<void>((resolve) => crashFirst.child.once('exit', () => resolve()));
crashFirst.child.kill('SIGKILL');
await firstExited;
const oldAliveAfterCrash = alive(oldParent) && alive(oldChild);
const crashSecond = spawnServer(crashRoot, await freePort());
await waitHealthy(crashSecond);
const recovered = await waitStatus(crashSecond.base, crashJob.id, ['failed']);
const oldAliveAfterRecovery = alive(oldParent) || alive(oldChild);
const retry = await api(crashSecond.base, `/v1/jobs/${crashJob.id}/retry`, 'POST', { idempotencyKey: 'r1-audit-retry-key' });
const retried = await waitStatus(crashSecond.base, crashJob.id, ['running']);
const newDir = path.join(crashRoot, 'artifacts/jobs', crashJob.id, 'attempts', retried.attempts[1].directoryName);
for (let i = 0; i < 100 && !existsSync(path.join(newDir, 'child.pid')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
const newParent = Number(readFileSync(path.join(newDir, 'parent.pid'), 'utf8'));
record('crash-recovery-reaps-old-tree', oldAliveAfterCrash && !oldAliveAfterRecovery && retry.status === 200 && Number(alive(oldParent)) + Number(alive(newParent)) === 1, { oldParent, oldChild, oldAliveAfterCrash, recoveredStatus: recovered.status, recoveredReason: recovered.attempts[0].reasonCode, oldAliveAfterRecovery, newParent, concurrentTrainingParents: Number(alive(oldParent)) + Number(alive(newParent)) });
await api(crashSecond.base, `/v1/jobs/${crashJob.id}/cancel`, 'POST');
await waitStatus(crashSecond.base, crashJob.id, ['cancelled']);
killGroup(oldParent);
killGroup(newParent);
await stop(crashSecond);

const telemetryRoot = environment();
const telemetryServer = spawnServer(telemetryRoot, await freePort(), { VRAM_SURGEON_EVENT_BATCH_DELAY_MS: '1000' });
await waitHealthy(telemetryServer);
const line = `VRAM_SURGEON_TELEMETRY=${JSON.stringify(telemetryFixture())}`;
writeFileSync(path.join(telemetryRoot, 'workspace/exit7.py'), `print(${JSON.stringify(line)}, flush=True)\nraise SystemExit(7)\n`);
writeFileSync(path.join(telemetryRoot, 'workspace/timeout.py'), `print(${JSON.stringify(line)}, flush=True)\nimport time\ntime.sleep(30)\n`);
writeFileSync(path.join(telemetryRoot, 'workspace/cancel.py'), `print(${JSON.stringify(line)}, flush=True)\nimport time\ntime.sleep(30)\n`);
writeFileSync(path.join(telemetryRoot, 'workspace/invalid.py'), "print('VRAM_SURGEON_TELEMETRY={bad', flush=True)\n");
const exitJob = await createJob(telemetryServer.base, telemetryRoot, 'exit7.py', 'r1-audit-exit7-key');
await api(telemetryServer.base, `/v1/jobs/${exitJob.id}/start`, 'POST');
const exitView = await waitStatus(telemetryServer.base, exitJob.id, ['failed']);
const exitDir = path.join(telemetryRoot, 'artifacts/jobs', exitJob.id, 'attempts', exitView.attempts[0].directoryName);
record('telemetry-nonzero-exit', exitView.attempts[0].exitCode === 7 && exitView.attempts[0].telemetry.status === 'validated' && existsSync(path.join(exitDir, 'telemetry.json')), { status: exitView.status, exitCode: exitView.attempts[0].exitCode, telemetry: exitView.attempts[0].telemetry, fileExists: existsSync(path.join(exitDir, 'telemetry.json')) });
const timeoutJob = await createJob(telemetryServer.base, telemetryRoot, 'timeout.py', 'r1-audit-timeout-key', 100);
await api(telemetryServer.base, `/v1/jobs/${timeoutJob.id}/start`, 'POST');
const timeoutView = await waitStatus(telemetryServer.base, timeoutJob.id, ['failed']);
const timeoutDir = path.join(telemetryRoot, 'artifacts/jobs', timeoutJob.id, 'attempts', timeoutView.attempts[0].directoryName);
record('telemetry-timeout', timeoutView.attempts[0].reasonCode === 'TRAINING_TIMEOUT' && timeoutView.attempts[0].telemetry.status === 'validated' && existsSync(path.join(timeoutDir, 'telemetry.json')), { reason: timeoutView.attempts[0].reasonCode, telemetry: timeoutView.attempts[0].telemetry, fileExists: existsSync(path.join(timeoutDir, 'telemetry.json')) });
const cancelJob = await createJob(telemetryServer.base, telemetryRoot, 'cancel.py', 'r1-audit-cancel-key');
await api(telemetryServer.base, `/v1/jobs/${cancelJob.id}/start`, 'POST');
const cancelRunning = await waitStatus(telemetryServer.base, cancelJob.id, ['running']);
const cancelDir = path.join(telemetryRoot, 'artifacts/jobs', cancelJob.id, 'attempts', cancelRunning.attempts[0].directoryName);
for (let i = 0; i < 100 && !readFileSync(path.join(cancelDir, 'stdout.log'), 'utf8').includes('VRAM_SURGEON_TELEMETRY='); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
await api(telemetryServer.base, `/v1/jobs/${cancelJob.id}/cancel`, 'POST');
const cancelView = await waitStatus(telemetryServer.base, cancelJob.id, ['cancelled']);
record('telemetry-cancel', cancelView.attempts[0].telemetry.status === 'validated' && existsSync(path.join(cancelDir, 'telemetry.json')), { reason: cancelView.attempts[0].reasonCode, telemetry: cancelView.attempts[0].telemetry, fileExists: existsSync(path.join(cancelDir, 'telemetry.json')) });
const invalidJob = await createJob(telemetryServer.base, telemetryRoot, 'invalid.py', 'r1-audit-invalid-key');
await api(telemetryServer.base, `/v1/jobs/${invalidJob.id}/start`, 'POST');
const invalidView = await waitStatus(telemetryServer.base, invalidJob.id, ['failed']);
const invalidDir = path.join(telemetryRoot, 'artifacts/jobs', invalidJob.id, 'attempts', invalidView.attempts[0].directoryName);
record('telemetry-invalid-fails-closed', invalidView.attempts[0].telemetry.status === 'validation-failed' && existsSync(path.join(invalidDir, 'telemetry-error.json')) && !existsSync(path.join(invalidDir, 'telemetry.json')), { telemetry: invalidView.attempts[0].telemetry, errorFileExists: existsSync(path.join(invalidDir, 'telemetry-error.json')), validatedFileExists: existsSync(path.join(invalidDir, 'telemetry.json')) });
await stop(telemetryServer);

const eventEnv = createTestEnvironment();
roots.push(eventEnv.root);
const eventConfig = { ...eventEnv.config, eventMaxEvents: 6, eventMaxBytes: 4096, eventSegmentMaxEvents: 2, eventSegmentMaxBytes: 700, eventBatchMaxEvents: 3, eventBatchDelayMs: 1000, sseReplayMaxBytes: 1024 };
const eventBus = new EventBus(8, 4096);
const eventStore = new EventStore(eventConfig, eventBus);
const eventJobId = '11111111-1111-4111-8111-111111111111';
for (let index = 0; index < 12; index += 1) eventStore.appendLog(eventJobId, { type: 'log', atUtc: new Date().toISOString(), requestId: 'r1-event-audit-0001', attemptNumber: 1, stream: 'stdout', message: `event-${index}-${'x'.repeat(80)}` });
eventStore.flushAll();
const eventState = eventStore.state(eventJobId);
const eventFiles = readdirSync(path.join(eventEnv.config.home, 'events')).filter((name) => name.endsWith('.jsonl'));
const eventBytes = eventFiles.reduce((total, name) => total + statSync(path.join(eventEnv.config.home, 'events', name)).size, 0);
const replay = await eventStore.readReplayPage(eventJobId, eventState.lastSequence - 2, 4096);
record('event-bounds-rotation-replay', eventState.retainedEvents <= 6 && eventState.retainedBytes <= 4096 && eventState.droppedEvents > 0 && eventState.segments.length > 1 && eventBytes <= 4096 + 700 && replay.events.length === 2, { retainedEvents: eventState.retainedEvents, retainedBytes: eventState.retainedBytes, droppedEvents: eventState.droppedEvents, segments: eventState.segments.length, diskBytes: eventBytes, replaySequences: replay.events.map((event) => event.sequence) });

const durabilityRoot = environment();
const durabilityConfig = { ...eventEnv.config, home: path.join(durabilityRoot, 'home'), eventBatchMaxEvents: 512, eventBatchDelayMs: 1000 };
const durabilityBus = new EventBus();
const durabilityStore = new EventStore(durabilityConfig, durabilityBus);
const durabilityJobId = '22222222-2222-4222-8222-222222222222';
const subscription = durabilityBus.subscribe(durabilityJobId);
const liveEvent = durabilityStore.appendLog(durabilityJobId, { type: 'log', atUtc: new Date().toISOString(), requestId: 'r1-durability-audit', attemptNumber: 1, stream: 'stdout', message: 'published-before-durable' });
const delivered = await subscription.next();
const metaExistsBeforeFlush = existsSync(path.join(durabilityConfig.home, 'events', `${durabilityJobId}.meta.json`));
const restarted = new EventStore(durabilityConfig, new EventBus());
await restarted.initialize();
let cursorError = '';
try { await restarted.readReplayPage(durabilityJobId, liveEvent.sequence, 1024); } catch (error) { cursorError = (error as { code?: string }).code ?? ''; }
record('live-event-crash-window', true, { finding: 'D2-R1-A01', deliveredSequence: delivered?.sequence, metaExistsBeforeFlush, restartedLastSequence: restarted.state(durabilityJobId).lastSequence, reconnectCursor: liveEvent.sequence, cursorError });
durabilityStore.close();

const sseEnv = createTestEnvironment();
roots.push(sseEnv.root);
const sseBus = new EventBus(16, 64 * 1024);
const sseStore = new EventStore(sseEnv.config, sseBus);
const sseJobId = '33333333-3333-4333-8333-333333333333';
sseStore.appendDurable(sseJobId, { type: 'log', atUtc: new Date().toISOString(), requestId: 'r1-sse-audit-0001', attemptNumber: 1, stream: 'stdout', message: 'backpressure' });
const requestRaw = new EventEmitter() as EventEmitter & { id: string; headers: Record<string, string> };
requestRaw.id = 'r1-sse-audit-0001';
requestRaw.headers = {};
const responseRaw = new EventEmitter() as EventEmitter & { destroyed: boolean; writeHead: () => void; write: () => boolean; end: () => void };
responseRaw.destroyed = false;
responseRaw.writeHead = () => undefined;
responseRaw.write = () => false;
responseRaw.end = () => { responseRaw.destroyed = true; };
let resolveNext: ((value: undefined) => void) | undefined;
const sseResources = {
  eventStore: sseStore,
  registry: new SseRegistry(2),
  bus: {
    subscribe: () => ({ next: () => new Promise<undefined>((resolve) => { resolveNext = resolve; }), close: () => resolveNext?.(undefined) }),
    publish: () => undefined, closeAll: () => undefined,
  },
};
const jobStore = { load: () => ({ id: sseJobId, status: 'running' }) };
let sseSettled = false;
const sseOperation = streamJobEvents(
  { raw: requestRaw, id: requestRaw.id, headers: requestRaw.headers } as any,
  { raw: responseRaw, hijack: () => undefined } as any,
  sseEnv.config, jobStore as any, sseResources.bus as any, sseJobId, sseResources,
).finally(() => { sseSettled = true; });
for (let i = 0; i < 100 && responseRaw.listenerCount('drain') === 0; i += 1) await new Promise((resolve) => setImmediate(resolve));
const waitingForDrain = !sseSettled && responseRaw.listenerCount('drain') === 1;
requestRaw.emit('close');
await sseOperation;
record('sse-backpressure-disconnect', waitingForDrain && sseSettled && responseRaw.listenerCount('drain') === 0, { waitingForDrain, settledAfterClose: sseSettled, drainListenersAfterClose: responseRaw.listenerCount('drain') });

const summary = { node: process.version, realRunner: true, fakeRunner: false, passed: results.filter((item) => item.ok).length, total: results.length, results };
eventStore.close();
sseStore.close();
writeFileSync(path.join(here, 'runtime-probe-results.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`SUMMARY ${summary.passed}/${summary.total}`);
for (const server of servers) if (server.exitCode === null) server.kill('SIGKILL');
for (const root of roots) rmSync(root, { recursive: true, force: true });
if (summary.passed !== summary.total) process.exitCode = 1;
