import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CORE_SHA256, CORE_VERSION, requireKnownGpu, requireValidModel } from '../adapters/core.js';
import type { Config } from '../config.js';
import { ApiError } from '../http/errors.js';
import { canonicalJson, fsyncDirectory } from '../storage/atomicWrite.js';
import { draftJobObjectSchema, draftJobSchema } from '../schemas.js';
import { safeText } from '../security/redaction.js';
import { ensureDirectoryWithinRoot, findDatasetRoot } from '../security/paths.js';
import { statSync } from 'node:fs';

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const jobIdSchema = z.string().uuid();
const coreSha256Schema = z.object(Object.fromEntries(
  Object.keys(CORE_SHA256).map((key) => [key, z.string().regex(HASH_PATTERN)]),
)).strict();

export const draftJobAuditSchema = z.object({
  atUtc: z.string().datetime({ offset: true }),
  actor: z.string().min(1).max(200),
  requestId: z.string().min(1).max(200),
  action: z.literal('create'),
  result: z.literal('success'),
  coreSha256: coreSha256Schema,
}).strict();

export const draftJobSnapshotSchema = z.object({
  id: jobIdSchema,
  status: z.literal('draft'),
  createdAtUtc: z.string().datetime({ offset: true }),
  updatedAtUtc: z.string().datetime({ offset: true }),
  gpu: draftJobObjectSchema.shape.gpu,
  model: draftJobObjectSchema.shape.model,
  config: draftJobObjectSchema.shape.config,
  execution: draftJobObjectSchema.shape.execution,
  dataset: draftJobObjectSchema.shape.dataset,
  coreVersion: z.string().min(1).max(100),
  coreSha256: coreSha256Schema,
  audit: z.array(draftJobAuditSchema).length(1),
}).strict();

export type DraftJobInput = z.infer<typeof draftJobSchema>;
export type DraftJobAudit = z.infer<typeof draftJobAuditSchema>;
export type DraftJob = z.infer<typeof draftJobSnapshotSchema>;

const idempotencyRecordSchema = z.object({
  requestHash: z.string().regex(HASH_PATTERN),
  jobId: jobIdSchema,
}).strict();

type IdempotencyRecord = z.infer<typeof idempotencyRecordSchema>;

function jobsDirectory(config: Config): string {
  return ensureDirectoryWithinRoot(config.home, ['jobs']);
}

function idempotencyDirectory(config: Config): string {
  return path.join(jobsDirectory(config), '.idempotency');
}

function snapshotPath(config: Config, id: string): string {
  return path.join(jobsDirectory(config), `${id}.json`);
}

function auditPath(config: Config, id: string): string {
  return path.join(jobsDirectory(config), `${id}.audit.jsonl`);
}

function storageCorrupt(): ApiError {
  return new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
}

function jobNotFound(): ApiError {
  return new ApiError(404, 'JOB_NOT_FOUND', 'Job not found.');
}

function idempotencyConflict(): ApiError {
  return new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was used with different content.');
}

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function readOptionalJson<T>(filePath: string, parser: (raw: unknown) => T): T | undefined {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) return undefined;
    throw storageCorrupt();
  }

  try {
    const raw: unknown = JSON.parse(content);
    return parser(raw);
  } catch {
    throw storageCorrupt();
  }
}

function readRequiredJson<T>(filePath: string, parser: (raw: unknown) => T): T {
  const value = readOptionalJson(filePath, parser);
  if (value === undefined) throw storageCorrupt();
  return value;
}

function parseSnapshot(raw: unknown): DraftJob {
  const job = draftJobSnapshotSchema.parse(raw);
  if (job.coreVersion !== CORE_VERSION || canonicalJson(job.coreSha256) !== canonicalJson(CORE_SHA256)) throw storageCorrupt();
  if (canonicalJson(job.audit[0]?.coreSha256) !== canonicalJson(CORE_SHA256)) throw storageCorrupt();
  return job;
}

function parseAuditLines(content: string): DraftJobAudit[] {
  try {
    const lines = content.trim().split('\n');
    if (lines.length === 0 || lines.some((line) => line.trim() === '')) throw storageCorrupt();
    return lines.map((line) => draftJobAuditSchema.parse(JSON.parse(line) as unknown));
  } catch {
    throw storageCorrupt();
  }
}

function verifyAudit(config: Config, job: DraftJob): void {
  let content: string;
  try { content = readFileSync(auditPath(config, job.id), 'utf8'); } catch { throw storageCorrupt(); }
  if (canonicalJson(parseAuditLines(content)) !== canonicalJson(job.audit)) throw storageCorrupt();
}

function requestPayload(job: DraftJob): Omit<DraftJobInput, 'idempotencyKey'> {
  return {
    gpu: job.gpu,
    model: job.model,
    config: job.config,
    execution: job.execution,
    dataset: job.dataset,
  };
}

function requestHash(job: DraftJob): string {
  return createHash('sha256').update(canonicalJson(requestPayload(job)), 'utf8').digest('hex');
}

function payloadHash(input: DraftJobInput): string {
  const jobPayload = {
    gpu: input.gpu,
    model: input.model,
    config: input.config,
    execution: input.execution,
    dataset: input.dataset,
  };
  return createHash('sha256').update(canonicalJson(jobPayload), 'utf8').digest('hex');
}

function publishJsonExclusive(filePath: string, value: unknown): boolean {
  const temporary = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${randomUUID()}.tmp`,
  );
  let descriptor: number | undefined;
  try {
    descriptor = openSync(temporary, 'wx', 0o600);
    writeFileSync(descriptor, `${canonicalJson(value)}\n`, 'utf8');
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;

    try {
      linkSync(temporary, filePath);
      fsyncDirectory(path.dirname(filePath));
      return true;
    } catch (error) {
      if (hasErrorCode(error, 'EEXIST')) return false;
      throw error;
    }
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    try { unlinkSync(temporary); } catch { /* temporary may not exist */ }
  }
}

function resolveExistingJob(config: Config, record: IdempotencyRecord, expectedHash: string): DraftJob {
  if (record.requestHash !== expectedHash) throw idempotencyConflict();
  const job = readRequiredJson(snapshotPath(config, record.jobId), parseSnapshot);
  if (job.id !== record.jobId.toLowerCase()) throw storageCorrupt();
  if (requestHash(job) !== record.requestHash) throw storageCorrupt();
  verifyAudit(config, job);
  return job;
}

export function appendAudit(config: Config, jobId: string, entry: DraftJobAudit): void {
  const parsedId = jobIdSchema.safeParse(jobId);
  if (!parsedId.success) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid job id.');
  }

  const safeEntry = draftJobAuditSchema.parse({
    ...entry,
    actor: safeText(entry.actor, 200) || 'unknown',
    requestId: safeText(entry.requestId, 200) || 'unknown',
    coreSha256: structuredClone(entry.coreSha256),
  });
  const directory = jobsDirectory(config);
  const filePath = auditPath(config, parsedId.data.toLowerCase());
  const existing = lstatSync(filePath, { throwIfNoEntry: false });
  if (existing?.isSymbolicLink() === true) throw storageCorrupt();
  const descriptor = openSync(filePath, 'a', 0o600);
  try {
    writeFileSync(descriptor, `${canonicalJson(safeEntry)}\n`, 'utf8');
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  if (existing === undefined) fsyncDirectory(directory);
}

export function createDraftJob(
  config: Config,
  input: DraftJobInput,
  actor: string,
  requestId: string,
): DraftJob {
  const validated = draftJobSchema.parse(input);
  const expectedHash = payloadHash(validated);
  const keyHash = createHash('sha256').update(validated.idempotencyKey, 'utf8').digest('hex');
  const indexPath = path.join(idempotencyDirectory(config), `${keyHash}.json`);

  const directory = jobsDirectory(config);
  ensureDirectoryWithinRoot(directory, ['.idempotency']);

  const existingRecord = readOptionalJson(indexPath, (raw) => idempotencyRecordSchema.parse(raw));
  if (existingRecord !== undefined) return resolveExistingJob(config, existingRecord, expectedHash);

  const gpu = requireKnownGpu(validated.gpu);
  const model = requireValidModel(validated.model);
  const dataset = { ...validated.dataset, files: validated.dataset.files.map((file) => {
    const located = findDatasetRoot(config.datasetRoots, file.path);
    const stats = statSync(located.absolute);
    if (!stats.isFile() || stats.size !== file.sizeBytes) throw new ApiError(422, 'DATASET_MISMATCH', 'Dataset snapshot does not match the allowed files.');
    return file;
  }) };
  const snapshotInput = { ...validated, gpu, model, dataset };
  if (payloadHash(snapshotInput) !== expectedHash) throw storageCorrupt();

  const now = new Date().toISOString();
  const coreSha256 = structuredClone(CORE_SHA256);
  const job: DraftJob = {
    id: randomUUID(),
    status: 'draft',
    createdAtUtc: now,
    updatedAtUtc: now,
    gpu,
    model,
    config: validated.config,
    execution: validated.execution,
    dataset,
    coreVersion: CORE_VERSION,
    coreSha256,
    audit: [{
      atUtc: now,
      actor: safeText(actor, 200) || 'unknown',
      requestId: safeText(requestId, 200) || 'unknown',
      action: 'create',
      result: 'success',
      coreSha256: structuredClone(coreSha256),
    }],
  };

  const jobPath = snapshotPath(config, job.id);
  const publishedSnapshot = publishJsonExclusive(jobPath, job);
  if (!publishedSnapshot) throw storageCorrupt();

  let publishedRecord = false;
  try {
    // Make the audit durable before the idempotency record makes the job visible.
    appendAudit(config, job.id, job.audit[0]);
    publishedRecord = publishJsonExclusive(indexPath, {
      requestHash: expectedHash,
      jobId: job.id,
    } satisfies IdempotencyRecord);
  } finally {
    if (!publishedRecord) {
      try { unlinkSync(jobPath); } catch { /* snapshot may already be absent */ }
      try { unlinkSync(auditPath(config, job.id)); } catch { /* audit may already be absent */ }
    }
  }

  if (!publishedRecord) {
    const winningRecord = readRequiredJson(indexPath, (raw) => idempotencyRecordSchema.parse(raw));
    return resolveExistingJob(config, winningRecord, expectedHash);
  }

  return job;
}

export function getDraftJob(config: Config, id: string): DraftJob {
  const parsedId = jobIdSchema.safeParse(id);
  if (!parsedId.success) throw jobNotFound();
  const job = readOptionalJson(snapshotPath(config, parsedId.data.toLowerCase()), parseSnapshot);
  if (job === undefined) throw jobNotFound();
  if (job.id !== parsedId.data.toLowerCase()) throw storageCorrupt();
  verifyAudit(config, job);
  return job;
}
