import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CORE_SHA256 } from '../adapters/core.js';
import type { Config } from '../config.js';
import { getDraftJob, type DraftJob } from '../domain/jobs.js';
import { artifactMetadataSchema, attemptDirectory, verifyAttemptArtifacts } from '../domain/artifacts.js';
import { ApiError } from '../http/errors.js';
import { redactText, safeText } from '../security/redaction.js';
import { ensureDirectoryWithinRoot } from '../security/paths.js';
import { atomicWriteSync, canonicalJson, fsyncDirectory } from '../storage/atomicWrite.js';
import { jobIdParamsSchema, trainingExecutionSchema, trainingConfigSchema } from '../schemas.js';
import { EventBus } from './events.js';
import { EventStore } from './eventStore.js';
import { assertTransition, type JobStatus } from './stateMachine.js';

const HASH = /^[0-9a-f]{64}$/;
const coreSha256Schema = z.object(Object.fromEntries(Object.keys(CORE_SHA256).map((key) => [key, z.string().regex(HASH)]))).strict();

export const executionAuditSchema = z.object({
  atUtc: z.string().datetime({ offset: true }),
  actor: z.string().min(1).max(200),
  requestId: z.string().min(1).max(200),
  action: z.enum(['transition', 'retry', 'repair', 'recovery']),
  result: z.enum(['success', 'failure']),
  from: z.enum(['draft', 'validating', 'queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
  to: z.enum(['draft', 'validating', 'queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
  attemptNumber: z.number().int().positive().optional(),
  reasonCode: z.string().regex(/^[A-Z0-9_]{1,100}$/).optional(),
  idempotencyKeyHash: z.string().regex(HASH).optional(),
  coreSha256: coreSha256Schema,
}).strict();

export const attemptSchema = z.object({
  id: z.string().uuid(),
  instanceId: z.string().uuid().optional(),
  startToken: z.string().uuid().optional(),
  platform: z.enum(['aix', 'android', 'cygwin', 'darwin', 'freebsd', 'haiku', 'linux', 'netbsd', 'openbsd', 'sunos', 'win32']).optional(),
  process: z.object({
    pid: z.number().int().positive(),
    processGroupId: z.number().int().positive().nullable(),
    processStartToken: z.string().min(1).max(200),
  }).strict().optional(),
  number: z.number().int().positive().max(1000),
  directoryName: z.string().regex(/^[0-9a-f]{8}-[0-9a-f-]{27}$/),
  source: z.enum(['start', 'retry', 'repair']),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  config: trainingConfigSchema,
  execution: trainingExecutionSchema,
  artifacts: z.array(artifactMetadataSchema).length(5),
  createdAtUtc: z.string().datetime({ offset: true }),
  startedAtUtc: z.string().datetime({ offset: true }).optional(),
  endedAtUtc: z.string().datetime({ offset: true }).optional(),
  exitCode: z.number().int().nonnegative().nullable().optional(),
  signal: z.string().max(30).nullable().optional(),
  reasonCode: z.string().regex(/^[A-Z0-9_]{1,100}$/).optional(),
  telemetry: z.object({
    status: z.enum(['validated', 'not-reported', 'validation-failed']),
    capturedAtUtc: z.string().optional(),
    peakReservedGib: z.number().finite().nonnegative().nullable(),
    failureCode: z.string().regex(/^[A-Z0-9_]{1,100}$/).optional(),
    sha256: z.string().regex(HASH).optional(),
  }).strict(),
}).strict();

export const executionSnapshotSchema = z.object({
  schemaVersion: z.literal('vram-job-execution/1'),
  id: z.string().uuid(),
  draftSha256: z.string().regex(HASH),
  status: z.enum(['draft', 'validating', 'queued', 'running', 'succeeded', 'failed', 'cancelled']),
  currentAttemptNumber: z.number().int().positive().max(1000).optional(),
  cancelRequested: z.boolean(),
  attempts: z.array(attemptSchema).max(1000),
  audit: z.array(executionAuditSchema).max(10_000),
  idempotency: z.array(z.object({
    keyHash: z.string().regex(HASH),
    action: z.enum(['retry', 'repair']),
    planSha256: z.string().regex(HASH).optional(),
    attemptNumber: z.number().int().positive(),
  }).strict()).max(1000),
  createdAtUtc: z.string().datetime({ offset: true }),
  updatedAtUtc: z.string().datetime({ offset: true }),
  previousStateHash: z.string().regex(HASH),
  stateHash: z.string().regex(HASH),
}).strict();

export type ExecutionAudit = z.infer<typeof executionAuditSchema>;
export type Attempt = z.infer<typeof attemptSchema>;
export type ExecutionSnapshot = z.infer<typeof executionSnapshotSchema>;
export type JobView = Omit<DraftJob, 'status' | 'audit' | 'execution'> & {
  status: JobStatus;
  execution?: DraftJob['execution'];
  orchestration: Omit<ExecutionSnapshot, 'id' | 'draftSha256' | 'attempts' | 'audit' | 'stateHash' | 'previousStateHash'>;
  attempts: Attempt[];
  audit: (DraftJob['audit'][number] | ExecutionAudit)[];
};

export interface CommitOptions {
  attemptNumber?: number;
  reasonCode?: string;
  cancelRequested?: boolean;
  idempotencyKeyHash?: string;
}

function corrupt(): ApiError {
  return new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
}

function notFound(): ApiError {
  return new ApiError(404, 'JOB_NOT_FOUND', 'Job not found.');
}

function draftHash(draft: DraftJob): string {
  return createHash('sha256').update(canonicalJson(draft), 'utf8').digest('hex');
}

function stateHash(snapshot: Omit<ExecutionSnapshot, 'stateHash'>): string {
  return createHash('sha256').update(canonicalJson(snapshot), 'utf8').digest('hex');
}

function withStateHash(snapshot: Omit<ExecutionSnapshot, 'stateHash'>): ExecutionSnapshot {
  return { ...snapshot, stateHash: stateHash(snapshot) };
}

function jobsDirectory(config: Config): string {
  return ensureDirectoryWithinRoot(config.home, ['jobs']);
}

function executionPath(config: Config, jobId: string): string {
  return path.join(jobsDirectory(config), `${jobId}.execution.json`);
}

function executionAuditPath(config: Config, jobId: string): string {
  return path.join(jobsDirectory(config), `${jobId}.execution.audit.jsonl`);
}

function attemptPath(config: Config, jobId: string, attempt: Attempt): string {
  return path.join(attemptDirectory(config, jobId, attempt.directoryName), 'attempt.json');
}

function parseExecution(config: Config, raw: unknown, draft: DraftJob): ExecutionSnapshot {
  try {
    const snapshot = executionSnapshotSchema.parse(raw);
    if (snapshot.id !== draft.id || snapshot.draftSha256 !== draftHash(draft)) throw corrupt();
    const { stateHash: savedHash, ...unsigned } = snapshot;
    if (stateHash(unsigned) !== savedHash) throw corrupt();
    validateAttempts(config, snapshot);
    return snapshot;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw corrupt();
  }
}

function validateAttempts(config: Config, snapshot: ExecutionSnapshot): void {
  snapshot.attempts.forEach((attempt, index) => {
    if (attempt.number !== index + 1) throw corrupt();
    if (index < snapshot.attempts.length - 1 && !['succeeded', 'failed', 'cancelled'].includes(attempt.status)) throw corrupt();
    verifyAttemptArtifacts(config, snapshot.id, attempt.number, attempt.directoryName, attempt.artifacts);
    const mirrorPath = attemptPath(config, snapshot.id, attempt);
    const stats = lstatSync(mirrorPath, { throwIfNoEntry: false });
    if (stats !== undefined) {
      try {
        const mirror = attemptSchema.parse(JSON.parse(readFileSync(mirrorPath, 'utf8')) as unknown);
        if (mirror.id !== attempt.id || mirror.number !== attempt.number) throw corrupt();
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw corrupt();
      }
    }
  });
  const current = snapshot.attempts.find((attempt) => attempt.number === snapshot.currentAttemptNumber);
  if (snapshot.currentAttemptNumber !== undefined && current === undefined) throw corrupt();
  if (['queued', 'running'].includes(snapshot.status) && current?.status !== snapshot.status) throw corrupt();
  if (['succeeded', 'failed', 'cancelled'].includes(snapshot.status) && snapshot.currentAttemptNumber !== undefined && current?.status !== snapshot.status) throw corrupt();
}

function readExecution(config: Config, draft: DraftJob): ExecutionSnapshot | undefined {
  let content: string;
  try { content = readFileSync(executionPath(config, draft.id), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw corrupt();
  }
  try { return parseExecution(config, JSON.parse(content) as unknown, draft); }
  catch (error) {
    if (error instanceof ApiError) throw error;
    throw corrupt();
  }
}

function genesis(draft: DraftJob): ExecutionSnapshot {
  const now = draft.createdAtUtc;
  return withStateHash({
    schemaVersion: 'vram-job-execution/1', id: draft.id, draftSha256: draftHash(draft), status: 'draft',
    attempts: [], audit: [], idempotency: [], createdAtUtc: now, updatedAtUtc: now,
    cancelRequested: false, previousStateHash: '0'.repeat(64),
  });
}

function parseAuditLines(content: string): ExecutionAudit[] {
  try {
    const lines = content.trim().split('\n');
    if (lines.some((line) => line.trim() === '')) throw corrupt();
    return lines.map((line) => executionAuditSchema.parse(JSON.parse(line) as unknown));
  } catch { throw corrupt(); }
}

function reconcileAudit(config: Config, snapshot: ExecutionSnapshot): void {
  const filePath = executionAuditPath(config, snapshot.id);
  let existing: ExecutionAudit[] = [];
  const stats = lstatSync(filePath, { throwIfNoEntry: false });
  if (stats !== undefined) {
    if (!stats.isFile() || stats.isSymbolicLink()) throw corrupt();
    try { existing = parseAuditLines(readFileSync(filePath, 'utf8')); } catch { throw corrupt(); }
  }
  if (existing.length > snapshot.audit.length) throw corrupt();
  for (let index = 0; index < existing.length; index += 1) {
    if (canonicalJson(existing[index]) !== canonicalJson(snapshot.audit[index])) throw corrupt();
  }
  if (existing.length === snapshot.audit.length) return;
  const descriptor = openSync(filePath, 'a', 0o600);
  try {
    for (const entry of snapshot.audit.slice(existing.length)) {
      appendFileSync(descriptor, `${canonicalJson(entry)}\n`, 'utf8');
    }
    fsyncSync(descriptor);
  } finally { closeSync(descriptor); }
  if (stats === undefined) fsyncDirectory(path.dirname(filePath));
}

function mirrorAttempts(config: Config, snapshot: ExecutionSnapshot): void {
  for (const attempt of snapshot.attempts) {
    const filePath = attemptPath(config, snapshot.id, attempt);
    const content = `${canonicalJson(attempt)}\n`;
    const existing = lstatSync(filePath, { throwIfNoEntry: false });
    if (existing !== undefined) {
      if (!existing.isFile() || existing.isSymbolicLink()) throw corrupt();
      if (readFileSync(filePath, 'utf8') === content) continue;
    }
    atomicWriteSync(filePath, content);
  }
}

async function ensureTransitionEvents(snapshot: ExecutionSnapshot, store: EventStore): Promise<void> {
  for (const entry of snapshot.audit.slice(-32).filter((candidate) => candidate.from !== undefined && candidate.to !== undefined)) {
    const present = await store.hasTransition(snapshot.id, (event) => event.requestId === entry.requestId && event.status === entry.to && event.attemptNumber === entry.attemptNumber && event.reasonCode === entry.reasonCode);
    if (!present) store.transition(snapshot.id, entry.requestId, entry.to ?? snapshot.status, entry.attemptNumber, entry.reasonCode);
  }
}

export class JobStore {
  private readonly eventStore: EventStore;

  constructor(private readonly config: Config, private readonly bus: EventBus, eventStore?: EventStore) {
    this.eventStore = eventStore ?? new EventStore(config, bus);
  }

  async initialize(): Promise<void> {
    await this.eventStore.initialize();
  }

  close(): void {
    this.eventStore.close();
  }

  load(jobId: string): ExecutionSnapshot {
    const parsedId = jobIdParamsSchema.safeParse({ id: jobId });
    if (!parsedId.success) throw notFound();
    let draft: DraftJob;
    try { draft = getDraftJob(this.config, parsedId.data.id); }
    catch (error) {
      if (error instanceof ApiError && error.code === 'JOB_NOT_FOUND') throw error;
      throw error;
    }
    const snapshot = readExecution(this.config, draft) ?? genesis(draft);
    reconcileAudit(this.config, snapshot);
    mirrorAttempts(this.config, snapshot);
    this.eventStore.assertConsistent(snapshot.id);
    return snapshot;
  }

  view(jobId: string): JobView {
    const snapshot = this.load(jobId);
    const draft = getDraftJob(this.config, snapshot.id);
    return {
      ...draft,
      status: snapshot.status,
      attempts: structuredClone(snapshot.attempts),
      orchestration: {
        schemaVersion: snapshot.schemaVersion, status: snapshot.status, currentAttemptNumber: snapshot.currentAttemptNumber,
        cancelRequested: snapshot.cancelRequested, idempotency: structuredClone(snapshot.idempotency),
        createdAtUtc: snapshot.createdAtUtc, updatedAtUtc: snapshot.updatedAtUtc,
      },
      audit: [...draft.audit, ...snapshot.audit],
    };
  }

  commit(current: ExecutionSnapshot, next: ExecutionSnapshot, to: JobStatus, action: ExecutionAudit['action'], requestId: string, options: CommitOptions = {}): ExecutionSnapshot {
    if (next.id !== current.id) throw corrupt();
    if (to !== current.status) assertTransition(current.status, to);
    const now = new Date().toISOString();
    const { stateHash: _oldHash, previousStateHash: _previousHash, ...unsigned } = next;
    const entry: ExecutionAudit = executionAuditSchema.parse({
      atUtc: now, actor: 'local-token', requestId: safeText(requestId, 200) || 'unknown', action,
      result: to === 'failed' ? 'failure' : 'success', from: current.status, to,
      attemptNumber: options.attemptNumber, reasonCode: options.reasonCode,
      idempotencyKeyHash: options.idempotencyKeyHash, coreSha256: structuredClone(CORE_SHA256),
    });
    const committed = withStateHash({
      ...unsigned, status: to, updatedAtUtc: now, previousStateHash: current.stateHash,
      cancelRequested: options.cancelRequested ?? next.cancelRequested,
      audit: [...next.audit, entry],
    });
    atomicWriteSync(executionPath(this.config, committed.id), `${canonicalJson(committed)}\n`);
    reconcileAudit(this.config, committed);
    mirrorAttempts(this.config, committed);
    const event = this.eventStore.transition(committed.id, entry.requestId, to, entry.attemptNumber, entry.reasonCode);
    this.bus.publish(committed.id, event);
    return committed;
  }

  auditOnly(current: ExecutionSnapshot, next: ExecutionSnapshot, action: ExecutionAudit['action'], requestId: string, reasonCode: string): ExecutionSnapshot {
    return this.commit(current, next, current.status, action, requestId, { reasonCode });
  }

  appendLog(jobId: string, attemptNumber: number, requestId: string, stream: 'stdout' | 'stderr', line: string): void {
    this.eventStore.appendLog(jobId, {
      type: 'log', atUtc: new Date().toISOString(), requestId, attemptNumber, stream,
      message: redactText(line, 65_536, [this.config.token, process.env.HF_TOKEN ?? '', process.env.HUGGING_FACE_HUB_TOKEN ?? '']),
    });
  }

  appendTelemetry(jobId: string, attemptNumber: number, requestId: string, peakReservedGib: number, status: 'validated' | 'validation-failed', reason?: string, failureCode?: string): void {
    const event = this.eventStore.appendDurable(jobId, {
      type: 'telemetry', atUtc: new Date().toISOString(), requestId, attemptNumber,
      message: status === 'validated'
        ? `Validated telemetry peak reserved VRAM: ${peakReservedGib} GiB${reason === undefined ? '' : `; attempt outcome: ${reason}`}.`
        : `Telemetry validation failed: ${failureCode ?? 'TELEMETRY_INVALID'}${reason === undefined ? '' : `; attempt outcome: ${reason}`}.`,
    });
    this.bus.publish(jobId, event);
  }

  async recover(jobId: string, requestId: string): Promise<ExecutionSnapshot> {
    let current = this.load(jobId);
    await ensureTransitionEvents(current, this.eventStore);
    if (current.status === 'validating' || current.status === 'running') {
      const next = structuredClone(current);
      if (current.status === 'running') {
        const attempt = next.attempts.find((candidate) => candidate.number === next.currentAttemptNumber);
        if (attempt === undefined) throw corrupt();
        attempt.status = 'failed';
        attempt.endedAtUtc = new Date().toISOString();
        attempt.exitCode = null;
        attempt.signal = null;
        attempt.reasonCode = 'PROCESS_LOST';
      }
      next.cancelRequested = false;
      current = this.commit(current, next, 'failed', 'recovery', requestId, { attemptNumber: current.currentAttemptNumber, reasonCode: 'RECOVERY_INTERRUPTED' });
    } else if (current.status === 'queued') {
      const next = structuredClone(current);
      current = this.auditOnly(current, next, 'recovery', requestId, 'RECOVERY_QUEUED');
    }
    await ensureTransitionEvents(current, this.eventStore);
    return current;
  }

  listExecutionIds(): string[] {
    const directory = path.join(this.config.home, 'jobs');
    const stats = lstatSync(directory, { throwIfNoEntry: false });
    if (stats === undefined) return [];
    if (!stats.isDirectory() || stats.isSymbolicLink()) throw corrupt();
    return readdirSync(directory)
      .filter((name) => /^[0-9a-f-]{36}\.execution\.json$/.test(name))
      .map((name) => name.slice(0, -'.execution.json'.length));
  }
}

export function freshAttemptId(): string {
  return randomUUID();
}

export function keyHash(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

export function findIdempotentAttempt(snapshot: ExecutionSnapshot, action: 'retry' | 'repair', hash: string, planSha256?: string): Attempt | undefined {
  const record = snapshot.idempotency.find((candidate) => candidate.keyHash === hash && candidate.action === action);
  if (record === undefined) return undefined;
  if (action === 'repair' && record.planSha256 !== planSha256) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was used with different content.');
  return snapshot.attempts.find((attempt) => attempt.number === record.attemptNumber);
}
