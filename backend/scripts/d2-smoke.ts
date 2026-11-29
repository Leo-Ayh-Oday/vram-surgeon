import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import SwaggerParser from '@apidevtools/swagger-parser';
import type { OpenAPI } from 'openapi-types';
import { analysisInput, createTestEnvironment, seedDatasetFiles, telemetryFixture } from '../test/fixtures.js';

const evidence = path.resolve(process.argv[2] ?? path.resolve('../docs/07_v2_evidence/backend-d2'));
mkdirSync(evidence, { recursive: true });
const environment = createTestEnvironment();
const port = 4178;
const base = `http://127.0.0.1:${port}`;
const scriptName = '真实 smoke 脚本.py';
writeFileSync(path.join(environment.config.workspaceRoot, scriptName), "import sys\nprint('PROCESS_SMOKE_REAL_PYTHON_OK')\nprint(sys.argv[1:])\n");
const pythonDirectory = path.join(environment.root, 'Python 运行时');
mkdirSync(pythonDirectory);
const configuredPython = path.join(pythonDirectory, 'python3');
if (process.platform !== 'win32') symlinkSync('/usr/bin/python3', configuredPython);
const trainingPython = process.platform === 'win32' ? 'python' : configuredPython;
const server = spawn(process.execPath, ['dist/server.js'], {
  cwd: path.resolve(import.meta.dirname, '..'),
  env: {
    ...process.env,
    HOST: '127.0.0.1', PORT: String(port),
    VRAM_SURGEON_HOME: environment.config.home,
    VRAM_SURGEON_DATASET_ROOTS: environment.config.datasetRoots.join(path.delimiter),
    VRAM_SURGEON_MODEL_ROOTS: environment.config.modelRoots.join(path.delimiter),
    VRAM_SURGEON_WORKSPACE_ROOT: environment.config.workspaceRoot,
    VRAM_SURGEON_OUTPUT_ROOT: environment.config.outputRoot,
    VRAM_SURGEON_ARTIFACT_ROOT: environment.config.artifactRoot,
    VRAM_SURGEON_TOKEN: environment.config.token,
    VRAM_SURGEON_CORS_ORIGINS: environment.allowedOrigin,
    VRAM_SURGEON_HF_ALLOW_NETWORK: 'false',
    VRAM_SURGEON_TRAIN_PYTHON: trainingPython,
    VRAM_SURGEON_LOG_LIMIT_BYTES: '1024',
    VRAM_SURGEON_EVENT_MAX_EVENTS: '256',
    VRAM_SURGEON_EVENT_MAX_BYTES: '262144',
    VRAM_SURGEON_EVENT_SEGMENT_MAX_EVENTS: '64',
    VRAM_SURGEON_EVENT_SEGMENT_MAX_BYTES: '131072',
    VRAM_SURGEON_EVENT_BATCH_MAX_EVENTS: '64',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (chunk: Buffer) => { serverLog += chunk.toString(); });
server.stderr.on('data', (chunk: Buffer) => { serverLog += chunk.toString(); });
const results: Array<{ endpoint: string; status: number; ok: boolean; code?: string }> = [];
let eventBounds: Record<string, unknown> | undefined;
let failedTelemetry: Record<string, unknown> | undefined;
const headers = { authorization: `Bearer ${environment.config.token}`, 'content-type': 'application/json' };

async function request(endpoint: string, payload?: unknown, expected = 200): Promise<Record<string, unknown>> {
  const response = await fetch(`${base}${endpoint}`, {
    method: payload === undefined ? 'GET' : 'POST', headers,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  const body = await response.json() as Record<string, unknown>;
  const error = body.error as { code?: string } | undefined;
  results.push({ endpoint, status: response.status, ok: response.status === expected, code: error?.code });
  if (response.status !== expected) throw new Error(`${endpoint}: expected ${expected}, received ${response.status}: ${response.status >= 400 ? JSON.stringify(body) : ''}`);
  return body;
}

try {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* wait for listener */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const health = await request('/health');
  const capabilities = (health.data as { capabilities: Record<string, boolean> }).capabilities;
  if (capabilities.training !== true || capabilities.sse !== true) throw new Error('D2 capabilities missing');
  const openApi = await request('/v1/openapi.json');
  await SwaggerParser.validate(JSON.parse(JSON.stringify(openApi)) as OpenAPI.Document);
  writeFileSync(path.join(evidence, 'openapi.json'), `${JSON.stringify(openApi, null, 2)}\n`);
  seedDatasetFiles(environment.config);
  const scan = await request('/v1/datasets/scan', { root: 'datasets' });
  const scanData = scan.data as { files: Array<{ path: string; sizeBytes: number }>; totalBytes: number };
  const input = analysisInput();
  const datasetSnapshot = {
    scanRoot: 'fixture-dataset', allocation: scanData.files.map((_, index) => index < 2 ? 'train' : index === 2 ? 'validation' : 'test'),
    files: scanData.files.map(({ path: filePath, sizeBytes }) => ({ path: filePath, sizeBytes })), tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(scanData.totalBytes / 4) },
  };
  interface SmokeAttempt {
    number: number;
    directoryName: string;
    source: string;
    status: string;
    exitCode: number | null;
    reasonCode?: string;
    execution: { kind: string };
    telemetry: { status: string };
  }
  interface SmokeJob {
    id: string;
    status: string;
    attempts: SmokeAttempt[];
    audit: unknown[];
  }
  const createAdditional = async (key: string, script: string, timeoutMs?: number): Promise<SmokeJob> => {
    const response = await request('/v1/jobs', { ...input, execution: { kind: 'process-smoke', script, args: [], ...(timeoutMs === undefined ? {} : { timeoutMs }) }, dataset: datasetSnapshot, idempotencyKey: key });
    return response.data as SmokeJob;
  };
  const readJob = async (id: string): Promise<SmokeJob> => {
    const response = await fetch(`${base}/v1/jobs/${id}`, { headers });
    if (!response.ok) throw new Error(`Job read failed: ${response.status}`);
    return (await response.json() as { data: SmokeJob }).data;
  };
  const waitForStatus = async (id: string, status: string): Promise<SmokeJob> => {
    let latest: SmokeJob | undefined;
    for (let attempt = 0; attempt < 150; attempt += 1) {
      latest = await readJob(id);
      if (latest.status === status) return latest;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Job ${id} did not reach ${status}; last=${latest?.status}`);
  };
  const created = await request('/v1/jobs', {
    ...input,
    execution: { kind: 'process-smoke', script: scriptName, args: ['中文 参数', '--smoke'] },
    dataset: datasetSnapshot,
    idempotencyKey: 'd2-real-process-smoke-key',
  });
  const job = created.data as { id: string; execution: { kind: string } };
  if (job.execution.kind !== 'process-smoke') throw new Error('Smoke kind was not frozen');

  const sseResponse = await fetch(`${base}/v1/jobs/${job.id}/events`, { headers: { authorization: `Bearer ${environment.config.token}`, 'x-request-id': 'd2-sse-smoke-0001' } });
  results.push({ endpoint: `/v1/jobs/${job.id}/events`, status: sseResponse.status, ok: sseResponse.status === 200 && sseResponse.headers.get('content-type')?.includes('text/event-stream') === true });
  if (!sseResponse.ok || sseResponse.body === null) throw new Error('SSE stream failed');
  const reader = sseResponse.body.getReader();
  const decoder = new TextDecoder();
  let sse = '';
  const started = await request(`/v1/jobs/${job.id}/start`, {});
  if ((started.data as { status: string }).status !== 'running' && (started.data as { status: string }).status !== 'succeeded') throw new Error('Unexpected start state');
  await request(`/v1/jobs/${job.id}/start`, {});
  while (!sse.includes('"status":"succeeded"')) {
    const chunk = await reader.read();
    if (chunk.done) break;
    sse += decoder.decode(chunk.value, { stream: true });
  }
  if (!sse.includes('PROCESS_SMOKE_REAL_PYTHON_OK') || !sse.includes('"status":"succeeded"')) throw new Error('SSE did not deliver real process log and terminal state');

  await request(`/v1/jobs/${job.id}`);
  const jobData = (await waitForStatus(job.id, 'succeeded')) as SmokeJob & { execution: { kind: string } };
  if (jobData.status !== 'succeeded' || jobData.attempts[0]?.execution.kind !== 'process-smoke' || jobData.attempts[0]?.telemetry.status !== 'not-reported') throw new Error('Process smoke was misreported as real GPU training');
  const attemptDirectory = path.join(environment.config.artifactRoot, 'jobs', job.id, 'attempts', jobData.attempts[0]?.directoryName ?? '');
  const log = readFileSync(path.join(attemptDirectory, 'stdout.log'), 'utf8');
  if (!log.includes('PROCESS_SMOKE_REAL_PYTHON_OK') || log.includes(environment.root)) throw new Error('Process log verification failed');

  const artifacts = await request(`/v1/jobs/${job.id}/artifacts`);
  const artifactList = (artifacts.data as { artifacts: Array<{ id: string; fileName: string; sha256: string; sizeBytes: number }> }).artifacts;
  const metadata = artifactList.find((artifact) => artifact.id === 'launch-powershell');
  if (metadata === undefined || artifactList.length !== 5) throw new Error('Artifact manifest incomplete');
  const download = await fetch(`${base}/v1/jobs/${job.id}/artifacts/download?artifactId=launch-powershell`, { headers });
  const downloaded = Buffer.from(await download.arrayBuffer());
  results.push({ endpoint: `/v1/jobs/${job.id}/artifacts/download`, status: download.status, ok: download.status === 200 && createHash('sha256').update(downloaded).digest('hex') === metadata.sha256 });
  if (download.status !== 200 || createHash('sha256').update(downloaded).digest('hex') !== metadata.sha256) throw new Error('Artifact download hash mismatch');

  const preview = await request('/v1/repair/preview', { jobId: job.id });
  if (!/^[0-9a-f]{64}$/.test((preview.data as { planSha256: string }).planSha256)) throw new Error('Repair preview hash missing');
  await request(`/v1/jobs/${job.id}/cancel`, {}, 409);
  await request(`/v1/jobs/${job.id}/retry`, { idempotencyKey: 'terminal-retry-smoke' }, 409);
  await request(`/v1/jobs/${job.id}/artifacts/download?artifactId=..%2Fsecret`, undefined, 400);
  await request('/v1/jobs/00000000-0000-4000-8000-000000000000/start', {}, 404);
  const unauthorized = await fetch(`${base}/v1/jobs/${job.id}/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  results.push({ endpoint: 'unauthorized-start', status: unauthorized.status, ok: unauthorized.status === 401 });
  if (unauthorized.status !== 401) throw new Error('Missing token was accepted');
  await request('/v1/jobs', { ...input, execution: { script: '../escape.py', args: [] }, dataset: datasetSnapshot, idempotencyKey: 'd2-invalid-script-smoke' }, 400);

  const sleepScript = 'smoke-sleep.py';
  const quickScript = 'smoke-quick.py';
  writeFileSync(path.join(environment.config.workspaceRoot, sleepScript), 'import time\ntime.sleep(30)\n');
  writeFileSync(path.join(environment.config.workspaceRoot, quickScript), "print('PROCESS_SMOKE_QUICK_OK')\n");
  const cancelJob = await createAdditional('d2-cancel-retry-smoke', sleepScript);
  await request(`/v1/jobs/${cancelJob.id}/start`, {});
  const cancelled = await request(`/v1/jobs/${cancelJob.id}/cancel`, {});
  if ((cancelled.data as SmokeJob).status !== 'cancelled') throw new Error('Cancel did not terminate the real process');
  await request(`/v1/jobs/${cancelJob.id}/cancel`, {});
  writeFileSync(path.join(environment.config.workspaceRoot, sleepScript), "print('PROCESS_SMOKE_RETRY_OK')\n");
  await request(`/v1/jobs/${cancelJob.id}/retry`, { idempotencyKey: 'd2-retry-smoke-key' });
  const retried = await waitForStatus(cancelJob.id, 'succeeded');
  if (retried.attempts.length !== 2 || retried.attempts[1]?.source !== 'retry') throw new Error('Retry did not create a new attempt');

  const failScript = 'smoke-fail.py';
  writeFileSync(path.join(environment.config.workspaceRoot, failScript), 'raise SystemExit(3)\n');
  const repairJob = await createAdditional('d2-repair-smoke', failScript);
  await request(`/v1/jobs/${repairJob.id}/start`, {});
  await waitForStatus(repairJob.id, 'failed');
  const oomLog = 'CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 8.00 GiB.';
  const repairPreview = await request('/v1/repair/preview', { jobId: repairJob.id, oomLog });
  writeFileSync(path.join(environment.config.workspaceRoot, failScript), "print('PROCESS_SMOKE_REPAIR_OK')\n");
  await request('/v1/repair/apply', { jobId: repairJob.id, oomLog, planSha256: (repairPreview.data as { planSha256: string }).planSha256, idempotencyKey: 'd2-repair-smoke-key' });
  const repaired = await waitForStatus(repairJob.id, 'succeeded');
  if (repaired.attempts.length !== 2 || repaired.attempts[1]?.source !== 'repair') throw new Error('Repair did not create a new attempt');

  writeFileSync(path.join(environment.config.workspaceRoot, sleepScript), 'import time\ntime.sleep(30)\n');
  const timeoutJob = await createAdditional('d2-timeout-smoke', sleepScript, 100);
  await request(`/v1/jobs/${timeoutJob.id}/start`, {});
  const timedOut = await waitForStatus(timeoutJob.id, 'failed');
  if (timedOut.attempts[0]?.reasonCode !== 'TRAINING_TIMEOUT') throw new Error('Timeout reason missing');

  const noisyScript = 'smoke-noisy.py';
  writeFileSync(path.join(environment.config.workspaceRoot, noisyScript), "for index in range(1000): print('x', flush=True)\n");
  const noisyJob = await createAdditional('d2-log-limit-smoke', noisyScript);
  await request(`/v1/jobs/${noisyJob.id}/start`, {});
  const noisy = await waitForStatus(noisyJob.id, 'failed');
  if (noisy.attempts[0]?.reasonCode !== 'LOG_LIMIT_EXCEEDED') throw new Error('Log limit reason missing');
  const eventDirectory = path.join(environment.config.home, 'events');
  const eventState = JSON.parse(readFileSync(path.join(eventDirectory, `${noisyJob.id}.meta.json`), 'utf8')) as { retainedEvents: number; retainedBytes: number; droppedEvents: number; segments: unknown[] };
  const eventFiles = readdirSync(eventDirectory).filter((name) => name.startsWith(`${noisyJob.id}.`) && name.endsWith('.jsonl'));
  const eventBytes = eventFiles.reduce((total, name) => total + statSync(path.join(eventDirectory, name)).size, 0);
  eventBounds = { retainedEvents: eventState.retainedEvents, retainedBytes: eventState.retainedBytes, droppedEvents: eventState.droppedEvents, segments: eventState.segments.length, diskBytes: eventBytes, maxEvents: 256, maxBytes: 262144 };
  if (eventState.retainedEvents > 256 || eventState.retainedBytes > 262144 || eventState.droppedEvents === 0 || eventState.segments.length < 2 || eventBytes > 262144 + 131072) throw new Error(`Bounded event rotation failed: ${JSON.stringify(eventBounds)}`);

  const telemetryScript = 'smoke-telemetry-exit7.py';
  writeFileSync(path.join(environment.config.workspaceRoot, telemetryScript), `print(${JSON.stringify(`VRAM_SURGEON_TELEMETRY=${JSON.stringify(telemetryFixture())}`)}, flush=True)\nraise SystemExit(7)\n`);
  const telemetryJob = await createAdditional('d2-failed-telemetry-smoke', telemetryScript);
  await request(`/v1/jobs/${telemetryJob.id}/start`, {});
  const telemetryFailed = await waitForStatus(telemetryJob.id, 'failed');
  const telemetryDirectory = path.join(environment.config.artifactRoot, 'jobs', telemetryJob.id, 'attempts', telemetryFailed.attempts[0]?.directoryName ?? '');
  failedTelemetry = { exitCode: telemetryFailed.attempts[0]?.exitCode, reasonCode: telemetryFailed.attempts[0]?.reasonCode, telemetry: telemetryFailed.attempts[0]?.telemetry, fileExists: existsSync(path.join(telemetryDirectory, 'telemetry.json')), evidence: 'fixture-schema-only-not-real-gpu' };
  if (telemetryFailed.attempts[0]?.exitCode !== 7 || telemetryFailed.attempts[0]?.telemetry.status !== 'validated' || !existsSync(path.join(telemetryDirectory, 'telemetry.json'))) throw new Error('Failed process telemetry was not persisted');

  writeFileSync(path.join(environment.config.workspaceRoot, sleepScript), 'import time\ntime.sleep(30)\n');
  const concurrencyFirst = await createAdditional('d2-concurrency-first', sleepScript);
  const concurrencySecond = await createAdditional('d2-concurrency-second', quickScript);
  await request(`/v1/jobs/${concurrencyFirst.id}/start`, {});
  const queued = await request(`/v1/jobs/${concurrencySecond.id}/start`, {});
  if ((queued.data as SmokeJob).status !== 'queued') throw new Error('Default GPU concurrency was not one');
  await request(`/v1/jobs/${concurrencyFirst.id}/cancel`, {});
  await waitForStatus(concurrencySecond.id, 'succeeded');

  writeFileSync(path.join(evidence, 'sse-smoke.log'), sse.replaceAll(environment.config.token, '[redacted]'));
  writeFileSync(path.join(evidence, 'smoke-results.json'), `${JSON.stringify({
    node: process.version,
    openapi: '3.1.0',
    runner: 'real-spawn-python-process',
    fakeRunner: false,
    processSmoke: 'PASS',
    realGpuTraining: 'PENDING_NO_CUDA_AND_NO_WINDOWS',
    windowsProcessTree: 'PENDING_REAL_WINDOWS',
    configuredPython,
    scriptName,
    jobId: job.id,
    terminalStatus: jobData.status,
    telemetryStatus: jobData.attempts[0]?.telemetry.status,
    auditEntries: jobData.audit.length,
    eventBounds,
    failedTelemetry,
    results,
  }, null, 2)}\n`);
  process.stdout.write(`D2 compiled HTTP/SSE smoke: ${results.length} checks passed; real Python process-smoke only, GPU/Windows training PENDING.\n`);
} finally {
  server.kill('SIGTERM');
  await new Promise<void>((resolve) => server.once('exit', () => resolve()));
  writeFileSync(path.join(evidence, 'server.log'), serverLog.replaceAll(environment.config.token, '[redacted]'));
  rmSync(environment.root, { recursive: true, force: true });
}
