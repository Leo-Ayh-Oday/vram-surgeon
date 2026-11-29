import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { computeVramBreakdown, diagnoseOom, generateArtifacts, solveAutoHeal } from '../../src/core/index.js';
import { buildApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import { loadConfig } from '../src/config.js';
import { analysisInput, createTestEnvironment, telemetryFixture, TEST_TOKEN, type TestEnvironment } from './fixtures.js';
import type { DraftJobInput } from '../src/domain/jobs.js';
import type { JobView } from '../src/orchestration/jobStore.js';
import { EventBus } from '../src/orchestration/events.js';
import { JobStore } from '../src/orchestration/jobStore.js';
import { JobCoordinator } from '../src/orchestration/coordinator.js';
import { redactText } from '../src/security/redaction.js';
import { assertTransition } from '../src/orchestration/stateMachine.js';
import { createProcessRunner, type TrainingRunRequest, type TrainingRunResult, type TrainingRunner } from '../src/orchestration/runner/processRunner.js';

interface ControlledCall {
  request: TrainingRunRequest;
  finish: (patch?: Partial<TrainingRunResult>) => void;
  aborted: boolean;
}

class ExplicitFakeRunner implements TrainingRunner {
  readonly fake = true;
  readonly calls: ControlledCall[] = [];
  logLine = '[FAKE TEST RUNNER]';

  run(request: TrainingRunRequest, hooks: { onLog: (stream: 'stdout' | 'stderr', line: string) => void }, signal: AbortSignal): Promise<TrainingRunResult> {
    const safeLine = redactText(this.logLine, 65_536, request.secrets);
    writeFileSync(request.stdoutPath, `${safeLine}\n`);
    writeFileSync(request.stderrPath, '');
    hooks.onLog('stdout', safeLine);
    return new Promise((resolve) => {
      let settled = false;
      const call: ControlledCall = {
        request, aborted: false,
        finish: (patch = {}) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', abort);
          resolve({
            exitCode: 0, signal: null, timedOut: false, logLimitExceeded: false, cancelled: false,
            spawnError: false, logError: false, telemetry: undefined, telemetryError: false, ...patch,
          });
        },
      };
      const abort = (): void => {
        call.aborted = true;
        call.finish({ cancelled: true, exitCode: null, signal: 'SIGKILL' });
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      this.calls.push(call);
    });
  }
}

const environments: TestEnvironment[] = [];
const temporaryDirectories: string[] = [];

function environment(): TestEnvironment {
  const value = createTestEnvironment();
  environments.push(value);
  writeFileSync(path.join(value.config.datasetRoots[0] ?? '', 'data.jsonl'), '{"text":"sample"}\n');
  writeFileSync(path.join(value.config.workspaceRoot, 'train.py'), "import sys\nprint('training-process', sys.argv[1:])\n");
  return value;
}

function temporary(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'vram-d2-'));
  temporaryDirectories.push(directory);
  return directory;
}

function jobInput(env: TestEnvironment, key = 'd2-idempotency-key'): DraftJobInput {
  const bytes = readFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl')).byteLength;
  return {
    ...analysisInput(),
    dataset: {
      scanRoot: 'dataset', allocation: ['train'], files: [{ path: 'data.jsonl', sizeBytes: bytes }],
      tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(bytes / 4) },
    },
    execution: { kind: 'training', script: 'train.py', args: ['--label', '中文 参数'] },
    idempotencyKey: key,
  };
}

async function createJob(app: Awaited<ReturnType<typeof buildApp>>, env: TestEnvironment, key?: string): Promise<JobView> {
  const response = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: env.authorization }, payload: jobInput(env, key) });
  expect(response.statusCode, response.payload).toBe(200);
  return response.json().data as JobView;
}

async function waitForStatus(app: Awaited<ReturnType<typeof buildApp>>, env: TestEnvironment, id: string, status: JobView['status']): Promise<JobView> {
  let latest: JobView | undefined;
  await vi.waitFor(async () => {
    const response = await app.inject({ method: 'GET', url: `/v1/jobs/${id}`, headers: { authorization: env.authorization } });
    expect(response.statusCode, response.payload).toBe(200);
    latest = response.json().data as JobView;
    expect(latest.status).toBe(status);
  }, { timeout: 5000, interval: 10 });
  if (latest === undefined) throw new Error('Missing job state');
  return latest;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const env of environments.splice(0)) rmSync(env.root, { recursive: true, force: true });
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('D2 state machine and orchestration', () => {
  it('allows only contractual transitions and new-attempt retries', () => {
    for (const [from, to] of [
      ['draft', 'validating'], ['validating', 'queued'], ['validating', 'failed'], ['queued', 'running'],
      ['queued', 'cancelled'], ['running', 'succeeded'], ['running', 'failed'], ['running', 'cancelled'],
      ['failed', 'queued'], ['cancelled', 'queued'],
    ] as const) expect(() => assertTransition(from, to)).not.toThrow();
    for (const [from, to] of [['draft', 'running'], ['succeeded', 'queued'], ['failed', 'running'], ['cancelled', 'running']] as const) {
      expect(() => assertTransition(from, to)).toThrowError(expect.objectContaining({ code: 'INVALID_JOB_STATE' }));
    }
  });

  it('starts once, persists core artifacts and audits every transition', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      const first = await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      const duplicate = await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      expect(first.statusCode, first.payload).toBe(200);
      expect(duplicate.statusCode, duplicate.payload).toBe(200);
      expect(runner.calls).toHaveLength(1);
      expect(runner.calls[0]?.request.args.slice(0, 1)).toEqual([path.join(env.config.workspaceRoot, 'train.py')]);
      expect(runner.calls[0]?.request.args.slice(1)).toEqual(['--label', '中文 参数']);
      expect(runner.calls[0]?.request.executable).toBe(env.config.trainingPython);
      expect(runner.calls[0]?.request.cwd).toContain(`${job.id}${path.sep}attempts`);
      expect(runner.calls[0]?.request.env.HF_HUB_OFFLINE).toBe('1');
      expect(runner.calls[0]?.request.env).not.toHaveProperty('SHOULD_NOT_LEAK');
      runner.calls[0]?.finish();
      const completed = await waitForStatus(app, env, job.id, 'succeeded');
      expect(completed.attempts).toHaveLength(1);
      const terminalReplay = await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      expect(terminalReplay.statusCode).toBe(200);
      expect(terminalReplay.json().data.attempts).toHaveLength(1);
      expect(runner.calls).toHaveLength(1);
      expect(completed.attempts[0]?.exitCode).toBe(0);
      expect(completed.audit.map((entry) => entry.action === 'create' ? entry.action : `${entry.from}->${entry.to}`)).toEqual([
        'create', 'draft->validating', 'validating->queued', 'queued->running', 'running->succeeded',
      ]);
      const input = analysisInput();
      const expected = generateArtifacts(input.model, input.gpu, input.config, computeVramBreakdown(input.gpu, input.model, input.config));
      const directory = path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', completed.attempts[0]?.directoryName ?? '');
      expect(readFileSync(path.join(directory, 'llama_factory.yaml'), 'utf8')).toBe(expected.llamaFactoryYaml);
      expect(readFileSync(path.join(directory, 'train_unsloth.py'), 'utf8')).toBe(expected.unslothPythonScript);
      expect(readFileSync(path.join(directory, 'launch.ps1'), 'utf8')).toBe(expected.launchPowerShellScript);
      expect(JSON.parse(readFileSync(path.join(directory, 'checklist.json'), 'utf8'))).toEqual(expected.checklist);
      const replay = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/events`, headers: { authorization: env.authorization } });
      expect(replay.statusCode).toBe(200);
      expect(replay.headers['content-type']).toContain('text/event-stream');
      expect(replay.payload).toContain('event: log');
      expect(replay.payload).toContain('"status":"succeeded"');
      expect(replay.payload).toContain('[FAKE TEST RUNNER]');
    } finally { await app.close(); }
  });

  it('cancels idempotently and retries into a fresh attempt without overwriting history', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      const cancel = () => app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/cancel`, headers: { authorization: env.authorization } });
      const [first, second] = await Promise.all([cancel(), cancel()]);
      expect(first.statusCode, first.payload).toBe(200);
      expect(second.statusCode, second.payload).toBe(200);
      expect(runner.calls).toHaveLength(1);
      expect(runner.calls[0]?.aborted).toBe(true);
      const cancelled = await waitForStatus(app, env, job.id, 'cancelled');
      const firstDirectory = cancelled.attempts[0]?.directoryName;
      const firstLog = readFileSync(path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', firstDirectory ?? '', 'stdout.log'), 'utf8');
      const retry = await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/retry`, headers: { authorization: env.authorization }, payload: { idempotencyKey: 'retry-key-0001' } });
      expect(retry.statusCode, retry.payload).toBe(200);
      const retryAgain = await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/retry`, headers: { authorization: env.authorization }, payload: { idempotencyKey: 'retry-key-0001' } });
      expect(retryAgain.statusCode).toBe(200);
      expect(runner.calls).toHaveLength(2);
      runner.calls[1]?.finish();
      const completed = await waitForStatus(app, env, job.id, 'succeeded');
      expect(completed.attempts.map((attempt) => attempt.number)).toEqual([1, 2]);
      expect(completed.attempts[0]?.directoryName).not.toBe(completed.attempts[1]?.directoryName);
      expect(readFileSync(path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', firstDirectory ?? '', 'stdout.log'), 'utf8')).toBe(firstLog);
      const invalid = await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/retry`, headers: { authorization: env.authorization }, payload: { idempotencyKey: 'retry-key-0002' } });
      expect(invalid.statusCode).toBe(409);
    } finally { await app.close(); }
  });

  it('queues behind one GPU job by default and honors explicit concurrency', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const first = await createJob(app, env, 'concurrent-key-1');
      const second = await createJob(app, env, 'concurrent-key-2');
      await app.inject({ method: 'POST', url: `/v1/jobs/${first.id}/start`, headers: { authorization: env.authorization } });
      const queued = await app.inject({ method: 'POST', url: `/v1/jobs/${second.id}/start`, headers: { authorization: env.authorization } });
      expect(queued.json().data.status).toBe('queued');
      expect(runner.calls).toHaveLength(1);
      runner.calls[0]?.finish();
      await waitForStatus(app, env, second.id, 'running');
      expect(runner.calls).toHaveLength(2);
      runner.calls[1]?.finish();
      await waitForStatus(app, env, second.id, 'succeeded');
    } finally { await app.close(); }

    const concurrentEnv = environment();
    const concurrentConfig: Config = { ...concurrentEnv.config, maxGpuJobs: 2 };
    const concurrentRunner = new ExplicitFakeRunner();
    const concurrentApp = await buildApp(concurrentConfig, undefined, concurrentRunner);
    try {
      const first = await createJob(concurrentApp, concurrentEnv, 'parallel-key-1');
      const second = await createJob(concurrentApp, concurrentEnv, 'parallel-key-2');
      await concurrentApp.inject({ method: 'POST', url: `/v1/jobs/${first.id}/start`, headers: { authorization: concurrentEnv.authorization } });
      await concurrentApp.inject({ method: 'POST', url: `/v1/jobs/${second.id}/start`, headers: { authorization: concurrentEnv.authorization } });
      expect(concurrentRunner.calls).toHaveLength(2);
      concurrentRunner.calls.forEach((call) => call.finish());
    } finally { await concurrentApp.close(); }
  });

  it('rejects missing, escaping, symlinked and mismatched training inputs before spawn', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const missing = jobInput(env, 'missing-execution');
      delete missing.execution;
      const missingResponse = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: env.authorization }, payload: missing });
      const missingJob = missingResponse.json().data as JobView;
      const missingStart = await app.inject({ method: 'POST', url: `/v1/jobs/${missingJob.id}/start`, headers: { authorization: env.authorization } });
      expect(missingStart.statusCode).toBe(422);
      expect(missingStart.json().error.code).toBe('TRAINING_CONFIG_REQUIRED');

      const outside = temporary();
      writeFileSync(path.join(outside, 'outside.py'), 'print(1)');
      symlinkSync(path.join(outside, 'outside.py'), path.join(env.config.workspaceRoot, 'linked.py'));
      for (const [key, script] of [['traversal', '../outside.py'], ['absolute', path.join(outside, 'outside.py')], ['symlink', 'linked.py']] as const) {
        const input = jobInput(env, `invalid-${key}`);
        if (input.execution !== undefined) input.execution.script = script;
        const created = await app.inject({ method: 'POST', url: '/v1/jobs', headers: { authorization: env.authorization }, payload: input });
        if (key !== 'symlink') {
          expect(created.statusCode).toBe(400);
          continue;
        }
        expect(created.statusCode, created.payload).toBe(200);
        const response = await app.inject({ method: 'POST', url: `/v1/jobs/${created.json().data.id}/start`, headers: { authorization: env.authorization } });
        expect(response.statusCode, response.payload).toBe(400);
        expect(response.json().error.code).toBe('PATH_OUTSIDE_ROOT');
      }
      const mismatch = await createJob(app, env, 'dataset-mismatch');
      writeFileSync(path.join(env.config.datasetRoots[0] ?? '', 'data.jsonl'), 'changed');
      const mismatchResponse = await app.inject({ method: 'POST', url: `/v1/jobs/${mismatch.id}/start`, headers: { authorization: env.authorization } });
      expect(mismatchResponse.statusCode).toBe(422);
      expect(mismatchResponse.json().error.code).toBe('DATASET_MISMATCH');
      expect(runner.calls).toHaveLength(0);
    } finally { await app.close(); }
  });

  it('applies only frozen-core repairs and makes repair/retry commands idempotent', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      runner.calls[0]?.finish({ exitCode: 1 });
      await waitForStatus(app, env, job.id, 'failed');
      const oomLog = 'CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 8.00 GiB.';
      const previewResponse = await app.inject({ method: 'POST', url: '/v1/repair/preview', headers: { authorization: env.authorization }, payload: { jobId: job.id, oomLog } });
      expect(previewResponse.statusCode, previewResponse.payload).toBe(200);
      const preview = previewResponse.json().data;
      const input = analysisInput();
      const expected = solveAutoHeal(input.gpu, input.model, input.config, diagnoseOom(oomLog, { breakdown: computeVramBreakdown(input.gpu, input.model, input.config) }));
      expect(preview.plan).toEqual(expected);
      expect((await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}`, headers: { authorization: env.authorization } })).json().data.attempts).toHaveLength(1);
      const payload = { jobId: job.id, oomLog, planSha256: preview.planSha256, idempotencyKey: 'repair-key-0001' };
      const mismatch = await app.inject({ method: 'POST', url: '/v1/repair/apply', headers: { authorization: env.authorization }, payload: { ...payload, planSha256: '0'.repeat(64), idempotencyKey: 'repair-key-invalid' } });
      expect(mismatch.statusCode).toBe(409);
      expect(mismatch.json().error.code).toBe('REPAIR_PLAN_MISMATCH');
      const apply = await app.inject({ method: 'POST', url: '/v1/repair/apply', headers: { authorization: env.authorization }, payload });
      expect(apply.statusCode, apply.payload).toBe(200);
      expect(apply.json().data.attempts[1].config).toEqual(expected.healedConfig);
      const duplicate = await app.inject({ method: 'POST', url: '/v1/repair/apply', headers: { authorization: env.authorization }, payload });
      expect(duplicate.statusCode).toBe(200);
      expect(duplicate.json().data.attempts).toHaveLength(2);
      expect(runner.calls).toHaveLength(2);
      runner.calls[1]?.finish();
      await waitForStatus(app, env, job.id, 'succeeded');
    } finally { await app.close(); }
  });

  it('fails closed when an interrupted attempt has no verifiable process identity', async () => {
    const env = environment();
    const firstRunner = new ExplicitFakeRunner();
    const firstApp = await buildApp(env.config, undefined, firstRunner);
    try {
      const job = await createJob(firstApp, env);
      await firstApp.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      await vi.waitFor(() => {
        const meta = JSON.parse(readFileSync(path.join(env.config.home, 'events', `${job.id}.meta.json`), 'utf8')) as { lastSequence: number };
        expect(meta.lastSequence).toBeGreaterThanOrEqual(4);
      });
      const bus = new EventBus();
      const store = new JobStore(env.config, bus);
      const coordinator = new JobCoordinator(env.config, store, bus, new ExplicitFakeRunner());
      await expect(coordinator.recover()).rejects.toMatchObject({ code: 'PROCESS_OWNERSHIP_UNVERIFIED' });
      firstRunner.calls[0]?.finish();
    } finally { await firstApp.close(); }
  });

  it('fails closed on tampered execution state, audit, events and artifacts', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      runner.calls[0]?.finish();
      const completed = await waitForStatus(app, env, job.id, 'succeeded');
      const statePath = path.join(env.config.home, 'jobs', `${job.id}.execution.json`);
      const originalState = readFileSync(statePath, 'utf8');
      const tampered = JSON.parse(originalState) as { attempts: Array<{ exitCode: number | null }> };
      tampered.attempts[0] = { ...tampered.attempts[0], exitCode: 99 };
      writeFileSync(statePath, JSON.stringify(tampered));
      let response = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}`, headers: { authorization: env.authorization } });
      expect(response.statusCode).toBe(500);
      expect(response.json().error.code).toBe('STORAGE_CORRUPT');
      writeFileSync(statePath, originalState);
      const auditPath = path.join(env.config.home, 'jobs', `${job.id}.execution.audit.jsonl`);
      const originalAudit = readFileSync(auditPath, 'utf8');
      writeFileSync(auditPath, '{broken\n');
      response = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}`, headers: { authorization: env.authorization } });
      expect(response.statusCode).toBe(500);
      writeFileSync(auditPath, originalAudit);
      const eventMetaPath = path.join(env.config.home, 'events', `${job.id}.meta.json`);
      const originalEventMeta = readFileSync(eventMetaPath, 'utf8');
      const tamperedEventMeta = JSON.parse(originalEventMeta) as { lastSequence: number };
      tamperedEventMeta.lastSequence += 1;
      writeFileSync(eventMetaPath, JSON.stringify(tamperedEventMeta));
      response = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}`, headers: { authorization: env.authorization } });
      expect(response.statusCode).toBe(500);
      writeFileSync(eventMetaPath, originalEventMeta);
      const artifactPath = path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', completed.attempts[0]?.directoryName ?? '', 'launch.sh');
      const originalArtifact = readFileSync(artifactPath, 'utf8');
      writeFileSync(artifactPath, `${originalArtifact}\ntampered`);
      response = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/artifacts/download?artifactId=launch-shell`, headers: { authorization: env.authorization } });
      expect(response.statusCode).toBe(500);
      expect(response.json().error.code).toBe('STORAGE_CORRUPT');
    } finally { await app.close(); }
  });

  it('lists and downloads verified core artifacts without path or symlink escapes', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      const empty = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/artifacts`, headers: { authorization: env.authorization } });
      expect(empty.statusCode).toBe(404);
      await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      runner.calls[0]?.finish();
      const completed = await waitForStatus(app, env, job.id, 'succeeded');
      const list = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/artifacts`, headers: { authorization: env.authorization } });
      expect(list.statusCode, list.payload).toBe(200);
      expect(list.json().data.artifacts).toHaveLength(5);
      const download = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/artifacts/download?artifactId=launch-powershell`, headers: { authorization: env.authorization } });
      expect(download.statusCode, download.payload).toBe(200);
      const metadata = list.json().data.artifacts.find((artifact: { id: string }) => artifact.id === 'launch-powershell') as { sha256: string; sizeBytes: number };
      expect(createHash('sha256').update(download.rawPayload).digest('hex')).toBe(metadata.sha256);
      expect(download.rawPayload.byteLength).toBe(metadata.sizeBytes);
      expect(download.headers['content-disposition']).toContain('launch.ps1');
      const traversal = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/artifacts/download?artifactId=..%2Fsecret`, headers: { authorization: env.authorization } });
      expect(traversal.statusCode).toBe(400);
      const directory = path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', completed.attempts[0]?.directoryName ?? '');
      rmSync(path.join(directory, 'launch.ps1'));
      symlinkSync(path.join(env.config.home, 'jobs', `${job.id}.json`), path.join(directory, 'launch.ps1'));
      const symlink = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/artifacts/download?artifactId=launch-powershell`, headers: { authorization: env.authorization } });
      expect(symlink.statusCode).toBe(500);
    } finally { await app.close(); }
  });

  it('streams live SSE log and terminal events with request IDs', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      await app.listen({ host: '127.0.0.1', port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === 'string') throw new Error('Missing server address');
      const response = await fetch(`http://127.0.0.1:${address.port}/v1/jobs/${job.id}/events`, { headers: { authorization: env.authorization, 'x-request-id': 'sse-request-0001' } });
      expect(response.status).toBe(200);
      expect(response.headers.get('x-request-id')).toBe('sse-request-0001');
      const reader = response.body?.getReader();
      if (reader === undefined) throw new Error('Missing SSE body');
      const decoder = new TextDecoder();
      let text = '';
      while (!text.includes('event: log')) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text += decoder.decode(chunk.value, { stream: true });
      }
      expect(text).toContain('[FAKE TEST RUNNER]');
      runner.calls[0]?.finish();
      while (!text.includes('"status":"succeeded"')) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text += decoder.decode(chunk.value, { stream: true });
      }
      expect(text).toContain('"status":"succeeded"');
      await reader.cancel();
    } finally { await app.close(); }
  });

  it('persists timeout failure and redacts secrets, paths and control characters from logs and SSE', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    runner.logLine = `${TEST_TOKEN} /home/private/token\r\nsecret\u0000`;
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      runner.calls[0]?.finish({ timedOut: true, exitCode: null, signal: 'SIGKILL' });
      const completed = await waitForStatus(app, env, job.id, 'failed');
      expect(completed.attempts[0]?.reasonCode).toBe('TRAINING_TIMEOUT');
      const directory = path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', completed.attempts[0]?.directoryName ?? '');
      const diskLog = readFileSync(path.join(directory, 'stdout.log'), 'utf8');
      const events = await app.inject({ method: 'GET', url: `/v1/jobs/${job.id}/events`, headers: { authorization: env.authorization } });
      for (const content of [diskLog, events.payload]) {
        expect(content).not.toContain(TEST_TOKEN);
        expect(content).not.toContain('/home/private');
        expect(content).not.toContain('\u0000');
        expect(content).not.toContain('\r');
      }
    } finally { await app.close(); }
  });

  it('validates and persists real telemetry summaries and rejects inconsistent telemetry', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    try {
      const job = await createJob(app, env);
      await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
      const report = telemetryFixture();
      runner.calls[0]?.finish({ telemetry: { ...report, torch: { ...report.torch, cudaAvailable: false } } });
      const failed = await waitForStatus(app, env, job.id, 'failed');
      expect(failed.attempts[0]?.reasonCode).toBe('TELEMETRY_VALUE_INVALID');
      const retry = await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/retry`, headers: { authorization: env.authorization }, payload: { idempotencyKey: 'valid-telemetry-retry' } });
      expect(retry.statusCode, retry.payload).toBe(200);
      runner.calls[1]?.finish({ telemetry: report });
      const completed = await waitForStatus(app, env, job.id, 'succeeded');
      expect(completed.attempts[1]?.telemetry).toMatchObject({ status: 'validated', capturedAtUtc: report.capturedAtUtc, peakReservedGib: 3.8 });
      expect(completed.attempts[1]?.telemetry.sha256).toMatch(/^[0-9a-f]{64}$/);
      const directory = path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', completed.attempts[1]?.directoryName ?? '');
      expect(JSON.parse(readFileSync(path.join(directory, 'telemetry.json'), 'utf8'))).toEqual(report);
    } finally { await app.close(); }
  });

  it('rejects a second live service instance for the same runtime home', async () => {
    const env = environment();
    const first = await buildApp(env.config);
    try {
      await expect(buildApp(env.config)).rejects.toMatchObject({ code: 'HOME_LOCKED' });
    } finally { await first.close(); }
  });

  it('repairs the crash window between atomic state and append-only audit files', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    const job = await createJob(app, env);
    await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
    runner.calls[0]?.finish();
    const completed = await waitForStatus(app, env, job.id, 'succeeded');
    await app.close();
    const auditPath = path.join(env.config.home, 'jobs', `${job.id}.execution.audit.jsonl`);
    writeFileSync(auditPath, readFileSync(auditPath, 'utf8').trimEnd().split('\n').slice(0, -1).join('\n') + '\n');
    const restarted = await buildApp(env.config);
    try {
      const recovered = (await restarted.inject({ method: 'GET', url: `/v1/jobs/${job.id}`, headers: { authorization: env.authorization } })).json().data as JobView;
      expect(recovered.audit).toEqual(completed.audit);
      const events = await restarted.inject({ method: 'GET', url: `/v1/jobs/${job.id}/events`, headers: { authorization: env.authorization } });
      expect(events.payload).toContain('"status":"succeeded"');
      expect(readFileSync(auditPath, 'utf8').trim().split('\n')).toHaveLength(completed.audit.length - 1);
    } finally { await restarted.close(); }
  });

  it('fails closed on unreferenced attempt directories instead of silently discarding history', async () => {
    const env = environment();
    const runner = new ExplicitFakeRunner();
    const app = await buildApp(env.config, undefined, runner);
    const job = await createJob(app, env);
    await app.inject({ method: 'POST', url: `/v1/jobs/${job.id}/start`, headers: { authorization: env.authorization } });
    runner.calls[0]?.finish();
    await waitForStatus(app, env, job.id, 'succeeded');
    await app.close();
    mkdirSync(path.join(env.config.artifactRoot, 'jobs', job.id, 'attempts', 'orphan-attempt'));
    await expect(buildApp(env.config)).rejects.toMatchObject({ code: 'STORAGE_CORRUPT' });
  });

  it('publishes concrete OpenAPI schemas for every D2 operation', async () => {
    const env = environment();
    const app = await buildApp(env.config);
    try {
      const document = (await app.inject({ method: 'GET', url: '/v1/openapi.json' })).json();
      for (const route of ['/v1/jobs/{id}/start', '/v1/jobs/{id}/cancel', '/v1/jobs/{id}/retry', '/v1/jobs/{id}/artifacts', '/v1/repair/preview', '/v1/repair/apply']) {
        const operation = route === '/v1/jobs/{id}/artifacts' ? document.paths[route].get : document.paths[route].post;
        expect(operation.responses['200'].content['application/json'].schema.properties.data.type, route).toBe('object');
      }
      expect(document.paths['/v1/jobs/{id}/events'].get.responses['200'].content['text/event-stream']).toBeDefined();
      expect(document.paths['/v1/jobs/{id}/artifacts/download'].get.responses['200'].content['application/octet-stream']).toBeDefined();
    } finally { await app.close(); }
  });
});

describe('D2 real process runner', () => {
  function request(directory: string, script: string, timeoutMs = 5000, logLimitBytes = 1024 * 1024): TrainingRunRequest {
    return {
      executable: process.platform === 'win32' ? 'python' : 'python3', args: [script, '中文 参数'], cwd: directory,
      env: { PATH: process.env.PATH ?? '', PYTHONIOENCODING: 'utf-8', HF_HUB_OFFLINE: '1' }, timeoutMs, logLimitBytes,
      stdoutPath: path.join(directory, 'stdout.log'), stderrPath: path.join(directory, 'stderr.log'), secrets: [TEST_TOKEN],
      identity: { instanceId: '11111111-1111-4111-8111-111111111111', attemptId: '22222222-2222-4222-8222-222222222222', startToken: '33333333-3333-4333-8333-333333333333' },
    };
  }

  it('uses argv, a minimal environment, UTF-8 paths and bounded redacted logs', async () => {
    const directory = temporary();
    const script = path.join(directory, '训练 script.py');
    writeFileSync(script, `import os,sys\nprint(sys.argv[1])\nprint(os.getcwd())\nprint(os.environ.get('HF_HUB_OFFLINE'))\nprint(os.environ.get('SHOULD_NOT_LEAK','missing'))\nprint('${TEST_TOKEN}')\nsys.stderr.write('stderr\\x00line\\n')\n`);
    const lines: string[] = [];
    const result = await createProcessRunner().run(request(directory, script), { onLog: (_stream, line) => lines.push(line) }, new AbortController().signal);
    expect(result.exitCode).toBe(0);
    expect(result.spawnError).toBe(false);
    const stdout = readFileSync(path.join(directory, 'stdout.log'), 'utf8');
    expect(stdout).toContain('中文 参数');
    expect(stdout).toContain('[path]');
    expect(stdout).toContain('missing');
    expect(stdout).not.toContain(TEST_TOKEN);
    expect(stdout).not.toContain(directory);
    expect(readFileSync(path.join(directory, 'stderr.log'), 'utf8')).not.toContain('\0');
    expect(lines.length).toBeGreaterThan(0);
  });

  it('spawns with shell false, detached POSIX execution and stream backpressure controls', async () => {
    const directory = temporary();
    const child = new EventEmitter() as EventEmitter & { pid: number; stdout: PassThrough; stderr: PassThrough; kill: () => void };
    child.pid = 4321;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = vi.fn();
    const pause = vi.spyOn(child.stdout, 'pause');
    const resume = vi.spyOn(child.stdout, 'resume');
    const spawnMock = vi.fn((_command: string, _args: readonly string[], _options: unknown) => {
      queueMicrotask(() => {
        child.stdout.write('argv-output\n');
        child.emit('close', 0, null);
      });
      return child as unknown as ChildProcess;
    });
    const result = await createProcessRunner({ spawnImplementation: spawnMock }).run(request(directory, 'train.py'), { onLog: () => undefined }, new AbortController().signal);
    expect(result.exitCode).toBe(0);
    expect(spawnMock).toHaveBeenCalledWith('python3', expect.any(Array), expect.objectContaining({ shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }));
    expect(pause).toHaveBeenCalled();
    expect(resume).toHaveBeenCalled();
  });

  it('terminates on timeout and records the timeout outcome', async () => {
    const directory = temporary();
    const script = path.join(directory, 'timeout.py');
    writeFileSync(script, 'import time\nprint("started", flush=True)\ntime.sleep(30)\n');
    const result = await createProcessRunner().run(request(directory, script, 150), { onLog: () => undefined }, new AbortController().signal);
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).not.toBe(0);
    expect(readFileSync(path.join(directory, 'stdout.log'), 'utf8')).toContain('started');
  });

  it.skipIf(process.platform === 'win32')('kills the POSIX process group including descendants', async () => {
    const directory = temporary();
    const script = path.join(directory, 'tree.py');
    writeFileSync(script, "import pathlib,subprocess,sys,time\nchild=subprocess.Popen([sys.executable,'-c','import time; time.sleep(30)'])\npathlib.Path('child.pid').write_text(str(child.pid))\nprint('ready',flush=True)\ntime.sleep(30)\n");
    const result = await createProcessRunner().run(request(directory, script, 500), { onLog: () => undefined }, new AbortController().signal);
    expect(result.timedOut).toBe(true);
    const childPid = Number(readFileSync(path.join(directory, 'child.pid'), 'utf8'));
    await vi.waitFor(() => {
      let running = true;
      try {
        const stat = readFileSync(`/proc/${childPid}/stat`, 'utf8');
        running = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] !== 'Z';
      } catch { running = false; }
      expect(running).toBe(false);
    });
  });

  it('terminates when a log stream exceeds its byte limit', async () => {
    const directory = temporary();
    const script = path.join(directory, 'noisy.py');
    writeFileSync(script, "import sys\nfor index in range(1000): print('x' * 100, flush=True)\n");
    const result = await createProcessRunner().run(request(directory, script, 5000, 1024), { onLog: () => undefined }, new AbortController().signal);
    expect(result.logLimitExceeded).toBe(true);
    expect(readFileSync(path.join(directory, 'stdout.log')).byteLength).toBeLessThanOrEqual(1024);
    expect(readFileSync(path.join(directory, 'stdout.log'), 'utf8')).toContain('log limit reached');
  });

  it('accepts configured Python paths with spaces and Chinese characters', () => {
    const root = temporary();
    const config = loadConfig({ VRAM_SURGEON_HOME: path.join(root, 'home'), VRAM_SURGEON_TOKEN: TEST_TOKEN, VRAM_SURGEON_TRAIN_PYTHON: 'C:\\Program Files\\Python 311\\运行时\\python.exe' });
    expect(config.trainingPython).toContain('运行时');
    expect(() => loadConfig({ VRAM_SURGEON_HOME: path.join(root, 'home2'), VRAM_SURGEON_TOKEN: TEST_TOKEN, VRAM_SURGEON_TRAIN_PYTHON: 'python\ncalc' })).toThrowError('TRAIN_PYTHON_INVALID');
  });
});
