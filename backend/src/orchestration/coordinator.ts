import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { validateTelemetry } from '../adapters/core.js';
import type { Config } from '../config.js';
import { attemptDirectory, persistAttemptArtifacts } from '../domain/artifacts.js';
import { getDraftJob, type DraftJob } from '../domain/jobs.js';
import { previewRepair, validateRepairPlan } from '../domain/repair.js';
import { ApiError } from '../http/errors.js';
import { findDatasetRoot, resolveWithinRoot, ensureDirectoryWithinRoot } from '../security/paths.js';
import { atomicWriteSync, canonicalJson } from '../storage/atomicWrite.js';
import { telemetrySchema, trainingConfigSchema, trainingExecutionSchema } from '../schemas.js';
import { EventBus } from './events.js';
import { findIdempotentAttempt, freshAttemptId, JobStore, keyHash, type Attempt, type ExecutionSnapshot, type JobView } from './jobStore.js';
import { createProcessRunner, type TrainingRunner, type TrainingRunResult } from './runner/processRunner.js';
import { recoverVerifiedProcessTree } from './processOwnership.js';

interface ActiveExecution {
  jobId: string;
  attemptNumber: number;
  requestId: string;
  abort: AbortController;
  done: Promise<void>;
}

function invalidState(): ApiError {
  return new ApiError(409, 'INVALID_JOB_STATE', 'The requested action is not valid for the current job state.');
}

function reasonFor(error: unknown): string {
  if (error instanceof ApiError) return error.code;
  if (error instanceof Error && /^[A-Z0-9_]{1,100}$/.test(error.message)) return error.message;
  return 'TRAINING_FAILED';
}

export class JobCoordinator {
  private readonly active = new Map<string, ActiveExecution>();
  private shuttingDown = false;
  private storageFailure = false;

  private assertOperational(): void {
    if (this.storageFailure) throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
  }

  constructor(
    private readonly config: Config,
    private readonly store: JobStore,
    private readonly bus: EventBus,
    private readonly runner: TrainingRunner = createProcessRunner(),
    private readonly instanceId: string = randomUUID(),
  ) {}

  async recover(): Promise<void> {
    await this.store.initialize();
    for (const jobId of this.store.listExecutionIds()) {
      const snapshot = this.store.load(jobId);
      if (snapshot.status === 'running') {
        const attempt = snapshot.attempts.find((candidate) => candidate.number === snapshot.currentAttemptNumber);
        if (attempt === undefined || attempt.instanceId === undefined || attempt.startToken === undefined || attempt.platform === undefined || attempt.process === undefined) {
          throw new ApiError(500, 'PROCESS_OWNERSHIP_UNVERIFIED', 'An interrupted process cannot be safely verified; service fails closed.');
        }
        await recoverVerifiedProcessTree({
          instanceId: attempt.instanceId, attemptId: attempt.id, startToken: attempt.startToken,
          platform: attempt.platform, process: attempt.process,
        }, this.config.processRecoveryTimeoutMs, this.config.trainingPython);
      }
      await this.store.recover(jobId, 'service-recovery');
    }
    for (const jobId of this.store.listExecutionIds()) this.verifyNoOrphanAttempts(jobId);
    this.pumpQueue();
  }

  start(jobId: string, requestId: string): JobView {
    this.assertOperational();
    let snapshot = this.store.load(jobId);
    if (snapshot.status !== 'draft') return this.store.view(jobId);
    const draft = getDraftJob(this.config, jobId);
    if (draft.execution === undefined) throw new ApiError(422, 'TRAINING_CONFIG_REQUIRED', 'A frozen training script and arguments are required.');
    snapshot = this.store.commit(snapshot, structuredClone(snapshot), 'validating', 'transition', requestId, { reasonCode: 'START_VALIDATING' });
    try {
      this.validateExecution(draft);
      const attempt = this.prepareAttempt(draft, draft.config, draft.execution, 'start');
      const next = structuredClone(snapshot);
      next.attempts.push(attempt);
      next.currentAttemptNumber = attempt.number;
      snapshot = this.store.commit(snapshot, next, 'queued', 'transition', requestId, { attemptNumber: attempt.number, reasonCode: 'START_QUEUED' });
    } catch (error) {
      const next = structuredClone(snapshot);
      snapshot = this.store.commit(snapshot, next, 'failed', 'transition', requestId, { reasonCode: reasonFor(error) });
      throw error;
    }
    this.pumpQueue();
    return this.store.view(jobId);
  }

  retry(jobId: string, idempotencyKey: string, requestId: string): JobView {
    this.assertOperational();
    const snapshot = this.store.load(jobId);
    const hash = keyHash(idempotencyKey);
    const existing = findIdempotentAttempt(snapshot, 'retry', hash);
    if (existing !== undefined) return this.store.view(jobId);
    if (snapshot.status !== 'failed' && snapshot.status !== 'cancelled') throw invalidState();
    const draft = getDraftJob(this.config, jobId);
    if (draft.execution === undefined) throw new ApiError(422, 'TRAINING_CONFIG_REQUIRED', 'A frozen training script and arguments are required.');
    this.validateExecution(draft);
    const baseConfig = snapshot.attempts.at(-1)?.config ?? draft.config;
    const attempt = this.prepareAttempt(draft, baseConfig, draft.execution, 'retry');
    const next = structuredClone(snapshot);
    next.attempts.push(attempt);
    next.currentAttemptNumber = attempt.number;
    next.idempotency.push({ keyHash: hash, action: 'retry', attemptNumber: attempt.number });
    next.cancelRequested = false;
    this.store.commit(snapshot, next, 'queued', 'retry', requestId, { attemptNumber: attempt.number, idempotencyKeyHash: hash, reasonCode: 'RETRY_QUEUED' });
    this.pumpQueue();
    return this.store.view(jobId);
  }

  applyRepair(jobId: string, oomLog: string | undefined, planSha256: string, idempotencyKey: string, requestId: string): JobView {
    this.assertOperational();
    const snapshot = this.store.load(jobId);
    const hash = keyHash(idempotencyKey);
    const existing = findIdempotentAttempt(snapshot, 'repair', hash, planSha256);
    if (existing !== undefined) return this.store.view(jobId);
    if (snapshot.status !== 'failed' && snapshot.status !== 'cancelled') throw invalidState();
    const draft = getDraftJob(this.config, jobId);
    if (draft.execution === undefined) throw new ApiError(422, 'TRAINING_CONFIG_REQUIRED', 'A frozen training script and arguments are required.');
    const baseConfig = snapshot.attempts.at(-1)?.config ?? draft.config;
    const repair = validateRepairPlan(draft, baseConfig, oomLog, planSha256);
    this.validateExecution(draft);
    const attempt = this.prepareAttempt(draft, trainingConfigSchema.parse(repair.plan.healedConfig), draft.execution, 'repair');
    const next = structuredClone(snapshot);
    next.attempts.push(attempt);
    next.currentAttemptNumber = attempt.number;
    next.idempotency.push({ keyHash: hash, action: 'repair', planSha256, attemptNumber: attempt.number });
    next.cancelRequested = false;
    this.store.commit(snapshot, next, 'queued', 'repair', requestId, { attemptNumber: attempt.number, idempotencyKeyHash: hash, reasonCode: 'REPAIR_QUEUED' });
    this.pumpQueue();
    return this.store.view(jobId);
  }

  view(jobId: string): JobView {
    this.assertOperational();
    return this.store.view(jobId);
  }

  preview(jobId: string, oomLog?: string): ReturnType<typeof previewRepair> {
    this.assertOperational();
    const snapshot = this.store.load(jobId);
    const draft = getDraftJob(this.config, jobId);
    return previewRepair(draft, snapshot.attempts.at(-1)?.config ?? draft.config, oomLog);
  }

  cancel(jobId: string, requestId: string): Promise<JobView> {
    this.assertOperational();
    const snapshot = this.store.load(jobId);
    if (snapshot.status === 'cancelled') return Promise.resolve(this.store.view(jobId));
    if (!['validating', 'queued', 'running'].includes(snapshot.status)) throw invalidState();
    if (snapshot.status === 'queued') {
      const next = structuredClone(snapshot);
      const attempt = next.attempts.find((candidate) => candidate.number === next.currentAttemptNumber);
      if (attempt !== undefined) {
        attempt.status = 'cancelled';
        attempt.endedAtUtc = new Date().toISOString();
        attempt.reasonCode = 'CANCELLED';
      }
      next.cancelRequested = false;
      this.store.commit(snapshot, next, 'cancelled', 'transition', requestId, { attemptNumber: snapshot.currentAttemptNumber, reasonCode: 'CANCELLED' });
      return Promise.resolve(this.store.view(jobId));
    }
    const active = this.active.get(jobId);
    if (snapshot.status === 'running' && active !== undefined) {
      if (!snapshot.cancelRequested) {
        const next = structuredClone(snapshot);
        next.cancelRequested = true;
        this.store.auditOnly(snapshot, next, 'transition', requestId, 'CANCEL_REQUESTED');
      }
      active.abort.abort();
      return active.done.then(() => this.store.view(jobId));
    }
    throw invalidState();
  }

  async close(): Promise<void> {
    this.shuttingDown = true;
    const running = [...this.active.values()];
    for (const active of running) active.abort.abort();
    await Promise.allSettled(running.map((active) => active.done));
    this.store.close();
    this.bus.closeAll();
  }

  private validateExecution(draft: DraftJob): void {
    if (draft.execution === undefined) throw new ApiError(422, 'TRAINING_CONFIG_REQUIRED', 'A frozen training script and arguments are required.');
    const execution = trainingExecutionSchema.parse(draft.execution);
    const script = resolveWithinRoot(this.config.workspaceRoot, execution.script);
    const stats = statSync(script.absolute);
    if (!stats.isFile() || !script.absolute.toLowerCase().endsWith('.py')) throw new ApiError(422, 'TRAINING_SCRIPT_INVALID', 'The training script must be a Python file inside the workspace root.');
    for (const file of draft.dataset.files) {
      const located = findDatasetRoot(this.config.datasetRoots, file.path);
      const fileStats = statSync(located.absolute);
      if (!fileStats.isFile() || fileStats.size !== file.sizeBytes) throw new ApiError(422, 'DATASET_MISMATCH', 'Dataset snapshot does not match the allowed files.');
    }
  }

  private prepareAttempt(draft: DraftJob, config: DraftJob['config'], execution: NonNullable<DraftJob['execution']>, source: Attempt['source']): Attempt {
    const number = this.store.load(draft.id).attempts.length + 1;
    if (number > 1000) throw new ApiError(409, 'ATTEMPT_LIMIT', 'The job has reached its attempt limit.');
    const directoryName = freshAttemptId();
    const artifacts = persistAttemptArtifacts(this.config, draft.id, number, directoryName, draft.gpu, draft.model, config);
    return {
      id: randomUUID(), instanceId: this.instanceId, startToken: randomUUID(), platform: process.platform,
      number, directoryName, source, status: 'queued', config: structuredClone(config),
      execution: structuredClone(execution), artifacts, createdAtUtc: new Date().toISOString(),
      telemetry: { status: 'not-reported', peakReservedGib: null },
    };
  }

  private pumpQueue(): void {
    if (this.shuttingDown || this.storageFailure) return;
    const queued = this.store.listExecutionIds()
      .map((jobId) => this.store.load(jobId))
      .filter((snapshot) => snapshot.status === 'queued')
      .sort((left, right) => left.updatedAtUtc.localeCompare(right.updatedAtUtc));
    for (const snapshot of queued) {
      if (this.active.size >= this.config.maxGpuJobs) break;
      this.launch(snapshot, [...snapshot.audit].reverse().find((entry) => entry.to === 'queued' && entry.attemptNumber === snapshot.currentAttemptNumber)?.requestId ?? 'service-scheduler');
    }
  }

  private launch(snapshot: ExecutionSnapshot, requestId: string): void {
    const attempt = snapshot.attempts.find((candidate) => candidate.number === snapshot.currentAttemptNumber);
    if (attempt === undefined || attempt.status !== 'queued') throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
    const next = structuredClone(snapshot);
    const nextAttempt = next.attempts.find((candidate) => candidate.number === attempt.number);
    if (nextAttempt === undefined) throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
    nextAttempt.status = 'running';
    nextAttempt.startedAtUtc = new Date().toISOString();
    this.store.commit(snapshot, next, 'running', 'transition', requestId, { attemptNumber: attempt.number, reasonCode: 'PROCESS_STARTED' });
    const active: ActiveExecution = {
      jobId: snapshot.id, attemptNumber: attempt.number, requestId, abort: new AbortController(), done: Promise.resolve(),
    };
    this.active.set(snapshot.id, active);
    active.done = this.execute(snapshot.id, attempt.number, requestId);
    void active.done.catch(() => undefined);
  }

  private async execute(jobId: string, attemptNumber: number, requestId: string): Promise<void> {
    let result: TrainingRunResult & { failureCode?: string };
    try {
      const snapshot = this.store.load(jobId);
      const attempt = snapshot.attempts.find((candidate) => candidate.number === attemptNumber);
      if (attempt === undefined) throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
      const directory = attemptDirectory(this.config, jobId, attempt.directoryName);
      result = await this.runner.run({
        executable: this.config.trainingPython,
        args: [resolveWithinRoot(this.config.workspaceRoot, attempt.execution.script).absolute, ...attempt.execution.args],
        cwd: directory,
        env: {
          PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', WINDIR: process.env.WINDIR ?? '',
          TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '', HOME: process.env.HOME ?? '', USERPROFILE: process.env.USERPROFILE ?? '',
          PYTHONIOENCODING: 'utf-8', PYTHONHASHSEED: '0', CUDA_VISIBLE_DEVICES: '0',
          HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', TOKENIZERS_PARALLELISM: 'false',
        },
        timeoutMs: attempt.execution.timeoutMs ?? this.config.trainingTimeoutMs,
        logLimitBytes: this.config.logLimitBytes,
        stdoutPath: path.join(directory, 'stdout.log'), stderrPath: path.join(directory, 'stderr.log'),
        secrets: [this.config.token, process.env.HF_TOKEN ?? '', process.env.HUGGING_FACE_HUB_TOKEN ?? ''],
        identity: { instanceId: this.instanceId, attemptId: attempt.id, startToken: attempt.startToken ?? '' },
      }, {
        onLog: (stream, line) => this.store.appendLog(jobId, attemptNumber, requestId, stream, line),
        onSpawn: (process) => {
          const current = this.store.load(jobId);
          if (current.status !== 'running' || current.currentAttemptNumber !== attemptNumber) throw new ApiError(500, 'INVALID_JOB_STATE', 'The training process started after its attempt changed state.');
          const next = structuredClone(current);
          const persisted = next.attempts.find((candidate) => candidate.number === attemptNumber);
          if (persisted === undefined) throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
          persisted.process = process;
          this.store.auditOnly(current, next, 'transition', requestId, 'PROCESS_IDENTITY_PERSISTED');
        },
      }, this.active.get(jobId)?.abort.signal ?? new AbortController().signal);
    } catch (error) {
      result = {
        exitCode: null, signal: null, timedOut: false, logLimitExceeded: false, cancelled: false,
        spawnError: false, logError: false, telemetry: undefined, telemetryError: false, failureCode: reasonFor(error),
      };
    }
    try {
      await this.complete(jobId, attemptNumber, requestId, result);
    } catch (error) {
      if (error instanceof ApiError && error.code.startsWith('TELEMETRY_')) {
        try {
          await this.complete(jobId, attemptNumber, requestId, { ...result, failureCode: error.code });
        } catch (completionError) {
          this.storageFailure = true;
          throw completionError;
        }
      } else {
        this.storageFailure = true;
        throw error;
      }
    } finally {
      this.active.delete(jobId);
      this.pumpQueue();
    }
  }

  private async complete(jobId: string, attemptNumber: number, requestId: string, result: TrainingRunResult & { failureCode?: string }): Promise<void> {
    const current = this.store.load(jobId);
    if (current.status !== 'running' || current.currentAttemptNumber !== attemptNumber) return;
    const next = structuredClone(current);
    const attempt = next.attempts.find((candidate) => candidate.number === attemptNumber);
    if (attempt === undefined) throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
    attempt.endedAtUtc = new Date().toISOString();
    attempt.exitCode = result.exitCode;
    attempt.signal = result.signal;
    if (result.logError) this.storageFailure = true;
    let status: 'succeeded' | 'failed' | 'cancelled' = 'succeeded';
    let reason: string | undefined;
    if (result.cancelled || current.cancelRequested) {
      status = 'cancelled'; reason = 'CANCELLED';
    } else if (result.timedOut) {
      status = 'failed'; reason = 'TRAINING_TIMEOUT';
    } else if (result.logLimitExceeded) {
      status = 'failed'; reason = 'LOG_LIMIT_EXCEEDED';
    } else if (result.spawnError || result.failureCode !== undefined || result.logError) {
      status = 'failed'; reason = result.logError ? 'STORAGE_CORRUPT' : result.failureCode ?? 'TRAINING_SPAWN_FAILED';
    } else if (result.exitCode !== 0) {
      status = 'failed'; reason = 'TRAINING_EXIT_NONZERO';
    }
    if (result.telemetry !== undefined || result.telemetryError) {
      const directory = attemptDirectory(this.config, jobId, attempt.directoryName);
      let failureCode: string | undefined;
      let report: unknown;
      if (!result.telemetryError && result.telemetry !== undefined) {
        const parsed = telemetrySchema.safeParse(result.telemetry);
        if (!parsed.success) failureCode = 'TELEMETRY_SCHEMA_INVALID';
        else {
          const allocator = parsed.data.torch.allocatorBackend.toLowerCase();
          const driverModel = parsed.data.os.driverModel.toLowerCase();
          if ((allocator !== 'native' && allocator !== 'cudaMallocAsync') || (driverModel !== 'unknown' && driverModel !== 'wddm' && driverModel !== 'tcc')) failureCode = 'TELEMETRY_SCHEMA_INVALID';
          else {
            try {
              validateTelemetry({ ...parsed.data, torch: { ...parsed.data.torch, allocatorBackend: allocator }, os: { ...parsed.data.os, driverModel } }, getDraftJob(this.config, jobId).gpu);
              report = parsed.data;
            } catch (error) { failureCode = reasonFor(error); }
          }
        }
      } else failureCode = 'TELEMETRY_INVALID';

      if (report !== undefined) {
        const parsed = telemetrySchema.parse(report);
        const content = `${canonicalJson(parsed)}\n`;
        atomicWriteSync(path.join(directory, 'telemetry.json'), content);
        attempt.telemetry = {
          status: 'validated', capturedAtUtc: parsed.capturedAtUtc,
          peakReservedGib: Math.max(...parsed.samples.map((sample) => sample.maxReservedGib)),
          sha256: createHash('sha256').update(content).digest('hex'),
        };
        this.store.appendTelemetry(jobId, attemptNumber, requestId, attempt.telemetry.peakReservedGib ?? 0, 'validated', reason);
      } else {
        const code = failureCode ?? 'TELEMETRY_INVALID';
        attempt.telemetry = { status: 'validation-failed', peakReservedGib: null, failureCode: code };
        atomicWriteSync(path.join(directory, 'telemetry-error.json'), `${canonicalJson({ schemaVersion: 'vram-telemetry-error/1', jobId, attemptNumber, atUtc: new Date().toISOString(), failureCode: code })}\n`);
        this.store.appendTelemetry(jobId, attemptNumber, requestId, 0, 'validation-failed', reason, code);
        if (status === 'succeeded') { status = 'failed'; reason = code; }
      }
    }
    attempt.status = status;
    attempt.reasonCode = reason;
    next.cancelRequested = false;
    this.store.commit(current, next, status, 'transition', requestId, { attemptNumber, reasonCode: reason });
  }

  private verifyNoOrphanAttempts(jobId: string): void {
    const snapshot = this.store.load(jobId);
    const parent = ensureDirectoryWithinRoot(this.config.artifactRoot, ['jobs', jobId, 'attempts']);
    const stats = lstatSync(parent, { throwIfNoEntry: false });
    if (stats === undefined) return;
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
    const expected = new Set(snapshot.attempts.map((attempt) => attempt.directoryName));
    if (readdirSync(parent).some((name) => !expected.has(name))) throw new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
  }
}
