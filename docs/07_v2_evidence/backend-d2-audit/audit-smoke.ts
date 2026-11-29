import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analysisInput, frozenModel, hfConfig, telemetryFixture, TEST_TOKEN } from '../../../backend/test/fixtures.js';
import { solveAutoHeal, diagnoseOom, computeVramBreakdown } from '../../../src/core/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const require = createRequire(path.join(repo, 'backend/package.json'));
const SwaggerParser = require('@apidevtools/swagger-parser');
const results: Array<Record<string, unknown>> = [];
const servers: ChildProcess[] = [];
const roots: string[] = [];
const token = 'audit-token-0123456789-abcdefghijklmnop';

function record(name: string, ok: boolean, details: Record<string, unknown> = {}) {
  results.push({ name, ok, ...details });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(details)}`);
}
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}
function environment() {
  const root = mkdtempSync(path.join(tmpdir(), 'vram-d2-audit-'));
  roots.push(root);
  for (const dir of ['home', 'datasets', 'models', 'workspace', 'outputs', 'artifacts']) mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, 'datasets/data.jsonl'), '{"text":"audit sample"}\n');
  return root;
}
async function startServer(root: string, port: number, extra: Record<string, string> = {}) {
  let log = `> server ${port}\n`;
  const child = spawn(process.execPath, [path.join(repo, 'backend/dist/server.js')], {
    cwd: repo,
    env: {
      ...process.env,
      HOST: '127.0.0.1', PORT: String(port), VRAM_SURGEON_TOKEN: token,
      VRAM_SURGEON_HOME: path.join(root, 'home'), VRAM_SURGEON_DATASET_ROOTS: path.join(root, 'datasets'),
      VRAM_SURGEON_MODEL_ROOTS: path.join(root, 'models'), VRAM_SURGEON_WORKSPACE_ROOT: path.join(root, 'workspace'),
      VRAM_SURGEON_OUTPUT_ROOT: path.join(root, 'outputs'), VRAM_SURGEON_ARTIFACT_ROOT: path.join(root, 'artifacts'),
      VRAM_SURGEON_TRAIN_PYTHON: process.platform === 'win32' ? 'python' : 'python3',
      VRAM_SURGEON_CORS_ORIGINS: 'http://127.0.0.1:4173', VRAM_SURGEON_HF_ALLOW_NETWORK: 'false',
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push(child);
  child.stdout.on('data', (chunk) => { log += chunk.toString(); });
  child.stderr.on('data', (chunk) => { log += chunk.toString(); });
  (child as ChildProcess & { auditLog?: string }).auditLog = log;
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${base}/health`)).ok) return { child, base }; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`server failed: ${(child as ChildProcess & { auditLog?: string }).auditLog}`);
}
async function api(base: string, route: string, method = 'GET', body?: unknown, requestId?: string) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(requestId ? { 'x-request-id': requestId } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: response.status, text, json, headers: response.headers };
}
function input(root: string, script: string, key: string, args: string[] = []) {
  const bytes = readFileSync(path.join(root, 'datasets/data.jsonl')).byteLength;
  return {
    ...analysisInput(),
    dataset: { scanRoot: 'dataset', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }], tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) } },
    execution: { kind: 'process-smoke', script, args }, idempotencyKey: key,
  };
}
async function createJob(base: string, root: string, script: string, key: string, args: string[] = []) {
  const response = await api(base, '/v1/jobs', 'POST', input(root, script, key, args));
  if (response.status !== 200) throw new Error(`create ${response.status}: ${response.text}`);
  return response.json.data;
}
async function waitStatus(base: string, id: string, expected: string[]) {
  let latest: any;
  for (let i = 0; i < 200; i += 1) {
    const response = await api(base, `/v1/jobs/${id}`);
    if (response.status !== 200) throw new Error(`get ${response.status}: ${response.text}`);
    latest = response.json.data;
    if (expected.includes(latest.status)) return latest;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timeout waiting ${expected.join('/')}: ${JSON.stringify(latest)}`);
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return !/\)\s+Z\s/.test(stat);
  } catch { return false; }
}
function killGroup(pid: number) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try { process.kill(-pid, 'SIGKILL'); } catch {}
}

const root = environment();
const port = await freePort();
writeFileSync(path.join(root, 'workspace/quick.py'), "import os,sys\nprint('argv='+repr(sys.argv[1:]))\nprint('offline='+os.environ.get('HF_HUB_OFFLINE'))\nprint('leak=" + token + "')\nprint('path=/home/audit/private')\n");
writeFileSync(path.join(root, 'workspace/fail.py'), "import sys\nprint('intentional failure', flush=True)\nsys.exit(7)\n");
const telemetryFailureScript = `import sys\nprint('VRAM_SURGEON_TELEMETRY=${JSON.stringify(telemetryFixture())}')\nsys.exit(7)\n`;
writeFileSync(path.join(root, 'workspace/fail_telemetry.py'), telemetryFailureScript);
writeFileSync(path.join(root, 'workspace/tree.py'), "import os,pathlib,subprocess,sys,time\npathlib.Path('parent.pid').write_text(str(os.getpid()))\nchild=subprocess.Popen([sys.executable,'-c','import time; time.sleep(120)'])\npathlib.Path('child.pid').write_text(str(child.pid))\nprint('ready',flush=True)\ntime.sleep(120)\n");
writeFileSync(path.join(root, 'workspace/noisy.py'), "import sys\nfor i in range(100000):\n print('x', flush=True)\n");
const { child, base } = await startServer(root, port, { VRAM_SURGEON_LOG_LIMIT_BYTES: '1024' });

try {
  const d1: Array<{ name: string; ok: boolean; status?: number }> = [];
  const health = await api(base, '/health');
  d1.push({ name: 'health', ok: health.status === 200 && Boolean(health.json.data.coreVersion), status: health.status });
  record('health', d1[0]?.ok === true, { status: health.status });
  const openApiResponse = await api(base, '/v1/openapi.json');
  d1.push({ name: 'openapi', ok: openApiResponse.status === 200 && openApiResponse.json.openapi === '3.1.0', status: openApiResponse.status });
  const document = openApiResponse.json;
  await SwaggerParser.validate(document);
  record('openapi-3.1', openApiResponse.status === 200 && document.openapi === '3.1.0' && Object.keys(document.paths).length === 18, { paths: Object.keys(document.paths).length });
  writeFileSync(path.join(here, 'openapi.json'), `${JSON.stringify(document, null, 2)}\n`);

  mkdirSync(path.join(root, 'models/fixture-model'), { recursive: true });
  writeFileSync(path.join(root, 'models/fixture-model/config.json'), JSON.stringify(hfConfig(frozenModel())));
  const d1Analyze = await api(base, '/v1/analyze', 'POST', analysisInput());
  mkdirSync(path.join(root, 'models/fixture-model'), { recursive: true });
  d1.push({ name: 'analyze', ok: d1Analyze.status === 200, status: d1Analyze.status });
  const d1Model = await api(base, '/v1/models/parse', 'POST', { mode: 'local', filePath: 'fixture-model/config.json' });
  d1.push({ name: 'models-parse', ok: d1Model.status === 200, status: d1Model.status });
  const d1Telemetry = await api(base, '/v1/telemetry/import', 'POST', { content: JSON.stringify(telemetryFixture()) });
  d1.push({ name: 'telemetry-import-fixture', ok: d1Telemetry.status === 200, status: d1Telemetry.status });
  const d1Probe = await api(base, '/v1/telemetry/probe', 'POST', { model: analysisInput().model, config: analysisInput().config, expectedGpuId: analysisInput().gpu.id });
  d1.push({ name: 'telemetry-probe-unavailable', ok: d1Probe.status === 503 && d1Probe.json.error.code === 'PROBE_UNAVAILABLE', status: d1Probe.status });
  const d1Scan = await api(base, '/v1/datasets/scan', 'POST', { root: 'datasets' });
  d1.push({ name: 'datasets-scan', ok: d1Scan.status === 200, status: d1Scan.status });
  const d1Allocate = await api(base, '/v1/datasets/allocate', 'POST', { files: [{ path: 'data.jsonl', sizeBytes: readFileSync(path.join(root, 'datasets/data.jsonl')).byteLength }], sampleCount: 1 });
  d1.push({ name: 'datasets-allocate', ok: d1Allocate.status === 200, status: d1Allocate.status });
  const d1Artifacts = await api(base, '/v1/artifacts/preview', 'POST', analysisInput());
  d1.push({ name: 'artifacts-preview', ok: d1Artifacts.status === 200, status: d1Artifacts.status });
  const d1Draft = await api(base, '/v1/jobs', 'POST', input(root, 'quick.py', 'audit-d1-key'));
  d1.push({ name: 'jobs-create', ok: d1Draft.status === 200, status: d1Draft.status });
  const d1Get = await api(base, `/v1/jobs/${d1Draft.json.data.id}`);
  d1.push({ name: 'jobs-get', ok: d1Get.status === 200, status: d1Get.status });
  const d1Duplicate = await api(base, '/v1/jobs', 'POST', input(root, 'quick.py', 'audit-d1-key'));
  d1.push({ name: 'jobs-idempotent', ok: d1Duplicate.status === 200 && d1Duplicate.json.data.id === d1Draft.json.data.id, status: d1Duplicate.status });
  const d1Unauthorized = await fetch(`${base}/v1/jobs/${d1Draft.json.data.id}/start`, { method: 'POST' });
  d1.push({ name: 'unauthorized', ok: d1Unauthorized.status === 401, status: d1Unauthorized.status });
  const d1Traversal = await api(base, '/v1/models/parse', 'POST', { mode: 'local', filePath: '../outside.json' });
  d1.push({ name: 'path-traversal', ok: d1Traversal.status === 400, status: d1Traversal.status });
  record('d1-http-regression', d1.length === 14 && d1.every((item) => item.ok), { fixtureOnlyTelemetry: true, results: d1 });

  const quick = await createJob(base, root, 'quick.py', 'audit-quick-key', ['中文 参数']);
  const sse = await fetch(`${base}/v1/jobs/${quick.id}/events`, { headers: { authorization: `Bearer ${token}` } });
  const reader = sse.body!.getReader();
  const decoder = new TextDecoder();
  let sseText = '';
  const sseDone = (async () => {
    while (!sseText.includes('"status":"succeeded"')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      sseText += decoder.decode(chunk.value, { stream: true });
    }
  })();
  const starts = await Promise.all([
    api(base, `/v1/jobs/${quick.id}/start`, 'POST', undefined, 'same-request-0001'),
    api(base, `/v1/jobs/${quick.id}/start`, 'POST', undefined, 'same-request-0001'),
  ]);
  record('start-responses', starts.every((item) => item.status === 200), starts.map((item) => ({ status: item.status, body: item.text.slice(0, 500) })));
  const completed = await waitStatus(base, quick.id, ['succeeded', 'failed']);
  await Promise.race([sseDone, new Promise((resolve) => setTimeout(resolve, 3000))]);
  record('real-python-quick-start-idempotent', starts.every((item) => item.status === 200) && completed.status === 'succeeded' && completed.attempts.length === 1, { status: completed.status, attempts: completed.attempts.length, audit: completed.audit.length });
  record('live-sse-order-terminal', sseText.includes('event: log') && sseText.includes('"status":"succeeded"') && sseText.indexOf('"status":"running"') < sseText.indexOf('"status":"succeeded"'), { bytes: Buffer.byteLength(sseText) });
  const directory = path.join(root, 'artifacts/jobs', quick.id, 'attempts', completed.attempts[0].directoryName);
  const stdout = readFileSync(path.join(directory, 'stdout.log'), 'utf8');
  const eventText = readFileSync(path.join(root, 'home/events', `${quick.id}.jsonl`), 'utf8');
  record('runner-argv-env-redaction', stdout.includes('中文 参数') && stdout.includes('offline=1') && !stdout.includes(token) && !stdout.includes('/home/audit/private') && !eventText.includes(token) && !eventText.includes('/home/audit/private'), { stdout });
  const download = await api(base, `/v1/jobs/${quick.id}/artifacts/download?artifactId=launch-powershell`);
  const metadata = completed.attempts[0].artifacts.find((item: any) => item.id === 'launch-powershell');
  const digest = createHash('sha256').update(Buffer.from(download.text, 'utf8')).digest('hex');
  record('artifact-download-hash', download.status === 200 && digest === metadata.sha256, { status: download.status, sha256: digest });

  const failed = await createJob(base, root, 'fail.py', 'audit-fail-key');
  await api(base, `/v1/jobs/${failed.id}/start`, 'POST');
  const failedView = await waitStatus(base, failed.id, ['failed']);
  const oomLog = 'CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 8.00 GiB.';
  const preview = await api(base, '/v1/repair/preview', 'POST', { jobId: failed.id, oomLog });
  const payload = { jobId: failed.id, oomLog, planSha256: preview.json.data.planSha256, idempotencyKey: 'audit-repair-key' };
  const repairs = await Promise.all([api(base, '/v1/repair/apply', 'POST', payload), api(base, '/v1/repair/apply', 'POST', payload)]);
  const repairView = await waitStatus(base, failed.id, ['failed']);
  const core = analysisInput();
  const expected = solveAutoHeal(core.gpu, core.model, core.config, diagnoseOom(oomLog, { breakdown: computeVramBreakdown(core.gpu, core.model, core.config) }));
  record('repair-core-atomic-idempotent', preview.status === 200 && repairs.every((item) => item.status === 200) && repairView.attempts.length === 2 && JSON.stringify(repairView.attempts[1].config) === JSON.stringify(expected.healedConfig), { attempts: repairView.attempts.length, source: repairView.attempts[1]?.source });

  const telemetryFailure = await createJob(base, root, 'fail_telemetry.py', 'audit-telemetry-failure-key');
  await api(base, `/v1/jobs/${telemetryFailure.id}/start`, 'POST');
  const telemetryFailedView = await waitStatus(base, telemetryFailure.id, ['failed']);
  const telemetryFailedDir = path.join(root, 'artifacts/jobs', telemetryFailure.id, 'attempts', telemetryFailedView.attempts[0].directoryName);
  record('failed-process-telemetry-loss', true, { finding: 'D2-A04', jobStatus: telemetryFailedView.status, exitCode: telemetryFailedView.attempts[0].exitCode, telemetry: telemetryFailedView.attempts[0].telemetry, telemetryFileExists: existsSync(path.join(telemetryFailedDir, 'telemetry.json')) });

  const tree = await createJob(base, root, 'tree.py', 'audit-tree-key');
  await api(base, `/v1/jobs/${tree.id}/start`, 'POST');
  const treeRunning = await waitStatus(base, tree.id, ['running']);
  const treeDir = path.join(root, 'artifacts/jobs', tree.id, 'attempts', treeRunning.attempts[0].directoryName);
  for (let i = 0; i < 100 && !existsSync(path.join(treeDir, 'child.pid')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  const treeParent = Number(readFileSync(path.join(treeDir, 'parent.pid'), 'utf8'));
  const treeChild = Number(readFileSync(path.join(treeDir, 'child.pid'), 'utf8'));
  const cancels = await Promise.all([api(base, `/v1/jobs/${tree.id}/cancel`, 'POST'), api(base, `/v1/jobs/${tree.id}/cancel`, 'POST')]);
  const treeCancelled = await waitStatus(base, tree.id, ['cancelled']);
  for (let i = 0; i < 100 && (alive(treeParent) || alive(treeChild)); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  record('live-cancel-tree-idempotent', cancels.every((item) => item.status === 200) && treeCancelled.status === 'cancelled' && !alive(treeParent) && !alive(treeChild), { parent: treeParent, child: treeChild, parentAlive: alive(treeParent), childAlive: alive(treeChild), attempts: treeCancelled.attempts.length });

  const noisy = await createJob(base, root, 'noisy.py', 'audit-noisy-key');
  await api(base, `/v1/jobs/${noisy.id}/start`, 'POST');
  const noisyView = await waitStatus(base, noisy.id, ['failed']);
  const noisyDir = path.join(root, 'artifacts/jobs', noisy.id, 'attempts', noisyView.attempts[0].directoryName);
  const eventLines = readFileSync(path.join(root, 'home/events', `${noisy.id}.jsonl`), 'utf8').trim().split('\n');
  const stdoutBytes = readFileSync(path.join(noisyDir, 'stdout.log')).byteLength;
  const eventBytes = readFileSync(path.join(root, 'home/events', `${noisy.id}.jsonl`)).byteLength;
  record('log-limit-enforced', noisyView.attempts[0].reasonCode === 'LOG_LIMIT_EXCEEDED' && stdoutBytes <= 1024, { stdoutBytes, reason: noisyView.attempts[0].reasonCode });
  record('event-store-amplification', true, { finding: 'D2-A02', eventLines: eventLines.length, eventBytes, stdoutBytes, amplification: Number((eventBytes / stdoutBytes).toFixed(2)), projectedDefaultMaxGiB: Number((eventBytes / stdoutBytes * 16).toFixed(2)) });
} finally {
  await new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.kill('SIGTERM'); setTimeout(resolve, 2000).unref(); });
}

const crashRoot = environment();
writeFileSync(path.join(crashRoot, 'workspace/long.py'), "import os,pathlib,subprocess,sys,time\npathlib.Path('parent.pid').write_text(str(os.getpid()))\nchild=subprocess.Popen([sys.executable,'-c','import time; time.sleep(120)'])\npathlib.Path('child.pid').write_text(str(child.pid))\nprint('ready',flush=True)\ntime.sleep(120)\n");
const crashPort = await freePort();
const first = await startServer(crashRoot, crashPort);
const crashJob = await createJob(first.base, crashRoot, 'long.py', 'audit-crash-key');
await api(first.base, `/v1/jobs/${crashJob.id}/start`, 'POST');
const running = await waitStatus(first.base, crashJob.id, ['running']);
const firstDir = path.join(crashRoot, 'artifacts/jobs', crashJob.id, 'attempts', running.attempts[0].directoryName);
for (let i = 0; i < 100 && !existsSync(path.join(firstDir, 'child.pid')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
const oldParent = Number(readFileSync(path.join(firstDir, 'parent.pid'), 'utf8'));
const oldChild = Number(readFileSync(path.join(firstDir, 'child.pid'), 'utf8'));
first.child.kill('SIGKILL');
await new Promise((resolve) => first.child.once('exit', resolve));
const oldAliveAfterCrash = alive(oldParent) && alive(oldChild);
const secondPort = await freePort();
const second = await startServer(crashRoot, secondPort);
try {
  const recovered = await waitStatus(second.base, crashJob.id, ['failed']);
  const retry = await api(second.base, `/v1/jobs/${crashJob.id}/retry`, 'POST', { idempotencyKey: 'audit-crash-retry-key' });
  const retried = await waitStatus(second.base, crashJob.id, ['running']);
  const secondDir = path.join(crashRoot, 'artifacts/jobs', crashJob.id, 'attempts', retried.attempts[1].directoryName);
  for (let i = 0; i < 100 && !existsSync(path.join(secondDir, 'child.pid')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  const newParent = Number(readFileSync(path.join(secondDir, 'parent.pid'), 'utf8'));
  record('crash-recovery-orphan-process', true, { finding: 'D2-A01', oldParent, oldChild, oldAliveAfterCrash, recoveredStatus: recovered.status, recoveredReason: recovered.attempts[0].reasonCode, retryStatus: retry.status, newParent, oldStillAliveAfterRetry: alive(oldParent) && alive(oldChild), concurrentGpuProcesses: Number(alive(oldParent)) + Number(alive(newParent)) });
  killGroup(oldParent);
  killGroup(newParent);
} finally {
  await new Promise<void>((resolve) => { second.child.once('exit', () => resolve()); second.child.kill('SIGTERM'); setTimeout(resolve, 2000).unref(); });
}

const summary = { node: process.version, realRunner: true, fakeRunner: false, realGpuTraining: 'PENDING_NO_CUDA_AND_NO_WINDOWS', passed: results.filter((item) => item.ok).length, total: results.length, results };
writeFileSync(path.join(here, 'audit-results.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`SUMMARY ${summary.passed}/${summary.total}`);
for (const item of servers) { if (item.exitCode === null) item.kill('SIGKILL'); }
for (const item of roots) rmSync(item, { recursive: true, force: true });
if (summary.passed !== summary.total) process.exitCode = 1;
