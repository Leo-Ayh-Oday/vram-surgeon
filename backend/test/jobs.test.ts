import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GPU_PRESETS } from '../../src/core/index.js';
import { estimateParamCount } from '../../src/core/index.js';
import { CORE_SHA256, CORE_VERSION } from '../src/adapters/core.js';
import type { Config } from '../src/config.js';
import {
  appendAudit,
  createDraftJob,
  getDraftJob,
} from '../src/domain/jobs.js';
import type { DraftJob, DraftJobAudit, DraftJobInput } from '../src/domain/jobs.js';
import { ApiError } from '../src/http/errors.js';

function draftInput(): DraftJobInput {
  const model = {
    modelId: 'test/model',
    numParams: 0,
    hiddenSize: 64,
    intermediateSize: 128,
    numHiddenLayers: 2,
    numAttentionHeads: 4,
    numKeyValueHeads: 2,
    headDim: 16,
    vocabSize: 256,
    tieWordEmbeddings: false,
    maxPositionEmbeddings: 512,
  };
  model.numParams = estimateParamCount(model);
  return {
    gpu: structuredClone(GPU_PRESETS[0] ?? (() => { throw new Error('Missing GPU'); })()),
    model,
    config: {
      mode: 'lora',
      batchSize: 2,
      seqLen: 128,
      gradAccumSteps: 4,
      loraRank: 8,
      loraAlpha: 16,
      loraTargetModules: ['q_proj', 'v_proj'],
      optimizer: 'adamw_8bit',
      gradCheckpointing: true,
      flashAttention2: true,
      fusedCrossEntropy: false,
      osEnv: 'linux_headless',
      expandableSegments: true,
      dynamicPadding: false,
    },
    dataset: {
      scanRoot: 'datasets/train',
      allocation: ['train', 'validation'],
      files: [
        { path: 'train.jsonl', sizeBytes: 1024 },
        { path: 'validation.jsonl', sizeBytes: 1024 },
      ],
      tokenEstimate: {
        exact: false,
        method: 'bytes_div_4',
        estimatedTokens: 512,
      },
    },
    idempotencyKey: 'idempotency-key-001',
  };
}

function testConfig(home: string): Config {
  return {
    host: '127.0.0.1',
    port: 4178,
    token: 'test-token-that-is-long-enough',
    generatedToken: false,
    home,
    workspaceRoot: path.join(home, 'workspace'),
    datasetRoots: [path.join(home, 'datasets')],
    modelRoots: [path.join(home, 'models')],
    outputRoot: path.join(home, 'outputs'),
    artifactRoot: path.join(home, 'artifacts'),
    corsOrigins: ['http://127.0.0.1:4173'],
    bodyLimit: 1024 * 1024,
    probePython: 'python3',
    trainingPython: 'python3',
    maxGpuJobs: 1,
    trainingTimeoutMs: 60_000,
    logLimitBytes: 1024 * 1024,
    artifactMaxBytes: 16 * 1024 * 1024,
    eventMaxEvents: 4096,
    eventMaxBytes: 16 * 1024 * 1024,
    eventSegmentMaxEvents: 512,
    eventSegmentMaxBytes: 1024 * 1024,
    eventBatchMaxEvents: 64,
    eventBatchDelayMs: 25,
    sseMaxConnections: 32,
    sseReplayMaxBytes: 1024 * 1024,
    sseQueueMaxBytes: 256 * 1024,
    processRecoveryTimeoutMs: 10_000,
    probePath: path.join(home, 'probe.py'),
    repositoryRoot: home,
    hfNetworkAllowed: false,
    hfMirrorAllowed: false,
  };
}

function expectApiError(callback: () => unknown, statusCode: number, code: string): void {
  let caught: unknown;
  try {
    callback();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  expect(caught).toMatchObject({ statusCode, code });
}

function snapshotPath(config: Config, job: Pick<DraftJob, 'id'>): string {
  return path.join(config.home, 'jobs', `${job.id}.json`);
}

function auditPath(config: Config, job: Pick<DraftJob, 'id'>): string {
  return path.join(config.home, 'jobs', `${job.id}.audit.jsonl`);
}

function auditLines(config: Config, job: Pick<DraftJob, 'id'>): DraftJobAudit[] {
  const content = readFileSync(auditPath(config, job), 'utf8').trim();
  return content.split('\n').map((line) => JSON.parse(line) as DraftJobAudit);
}

describe('draft job domain', () => {
  let home: string;
  let config: Config;

  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), 'vram-surgeon-jobs-'));
    mkdirSync(path.join(home, 'datasets'), { recursive: true });
    writeFileSync(path.join(home, 'datasets', 'train.jsonl'), Buffer.alloc(1024));
    writeFileSync(path.join(home, 'datasets', 'validation.jsonl'), Buffer.alloc(1024));
    config = testConfig(home);
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('persists an immutable draft snapshot with core metadata and a create audit', () => {
    const input = draftInput();
    const job = createDraftJob(config, input, 'local-user', 'request-001');

    expect(job.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(job.status).toBe('draft');
    expect(job.createdAtUtc).toBe(job.updatedAtUtc);
    expect(job.gpu).toEqual(input.gpu);
    expect(job.model).toEqual(input.model);
    expect(job.config).toEqual(input.config);
    expect(job.dataset).toEqual(input.dataset);
    expect(job.coreVersion).toBe(CORE_VERSION);
    expect(job.coreSha256).toEqual(CORE_SHA256);
    expect(job.audit).toEqual([{
      atUtc: job.createdAtUtc,
      actor: 'local-user',
      requestId: 'request-001',
      action: 'create',
      result: 'success',
      coreSha256: CORE_SHA256,
    }]);

    const persisted: unknown = JSON.parse(readFileSync(snapshotPath(config, job), 'utf8'));
    expect(persisted).toEqual(job);

    job.gpu.name = 'mutated return value';
    job.config.batchSize = 999;
    input.dataset.files[0].sizeBytes = 2048;
    const loaded = getDraftJob(config, job.id);
    expect(loaded.gpu.name).toBe('NVIDIA GeForce RTX 5050');
    expect(loaded.config.batchSize).toBe(2);
    expect(loaded.dataset.files[0].sizeBytes).toBe(1024);
  });

  it('returns the same job for an identical canonical request after restart without another audit', () => {
    const input = draftInput();
    const first = createDraftJob(config, input, 'first-actor', 'first-request');
    const reordered: DraftJobInput = {
      dataset: input.dataset,
      config: input.config,
      model: input.model,
      gpu: input.gpu,
      idempotencyKey: input.idempotencyKey,
    };
    const restartedConfig = testConfig(home);
    const second = createDraftJob(restartedConfig, reordered, 'second-actor', 'second-request');

    expect(second).toEqual(first);
    expect(second.audit[0].actor).toBe('first-actor');
    expect(second.audit[0].requestId).toBe('first-request');
    expect(auditLines(config, first)).toHaveLength(1);
    expect(readdirSync(path.join(home, 'jobs')).filter((name) => name.endsWith('.json')))
      .toEqual([`${first.id}.json`]);

    const keyHash = createHash('sha256').update(input.idempotencyKey, 'utf8').digest('hex');
    expect(readdirSync(path.join(home, 'jobs', '.idempotency'))).toEqual([`${keyHash}.json`]);
  });

  it('rejects a reused idempotency key with different content and preserves the original', () => {
    const input = draftInput();
    const first = createDraftJob(config, input, 'actor', 'request-001');
    const originalSnapshot = readFileSync(snapshotPath(config, first), 'utf8');
    const changed = draftInput();
    changed.config.batchSize = 4;

    expectApiError(
      () => createDraftJob(config, changed, 'actor', 'request-002'),
      409,
      'IDEMPOTENCY_CONFLICT',
    );
    expect(getDraftJob(config, first.id)).toEqual(first);
    expect(readFileSync(snapshotPath(config, first), 'utf8')).toBe(originalSnapshot);
    expect(auditLines(config, first)).toHaveLength(1);
  });

  it('resolves concurrent same-key calls to one job without overwriting snapshots', async () => {
    const input = draftInput();
    const jobs = await Promise.all(Array.from({ length: 12 }, (_unused, index) => Promise.resolve().then(() => (
      createDraftJob(config, input, `actor-${index}`, `request-${index}`)
    ))));

    expect(new Set(jobs.map((job) => job.id)).size).toBe(1);
    expect(jobs.every((job) => job.id === jobs[0].id)).toBe(true);
    expect(readdirSync(path.join(home, 'jobs')).filter((name) => name.endsWith('.json')))
      .toEqual([`${jobs[0].id}.json`]);
    expect(auditLines(config, jobs[0])).toHaveLength(1);
  });

  it('validates GET ids and returns 404 for malformed or missing jobs', () => {
    for (const id of ['', 'not-a-uuid', '../escape', '00000000-0000-0000-0000-00000000000g']) {
      expectApiError(() => getDraftJob(config, id), 404, 'JOB_NOT_FOUND');
    }

    const missingId = randomUUID();
    expectApiError(() => getDraftJob(config, missingId), 404, 'JOB_NOT_FOUND');

    const job = createDraftJob(config, draftInput(), 'actor', 'request-001');
    expect(getDraftJob(config, job.id.toUpperCase())).toEqual(job);
  });

  it('fails closed on malformed snapshot JSON and never replaces it', () => {
    const job = createDraftJob(config, draftInput(), 'actor', 'request-001');
    const filePath = snapshotPath(config, job);
    writeFileSync(filePath, '{"id":', 'utf8');
    const corrupted = readFileSync(filePath, 'utf8');

    expectApiError(() => getDraftJob(config, job.id), 500, 'STORAGE_CORRUPT');
    expectApiError(
      () => createDraftJob(config, draftInput(), 'actor', 'retry-request'),
      500,
      'STORAGE_CORRUPT',
    );
    expect(readFileSync(filePath, 'utf8')).toBe(corrupted);
  });

  it('fails closed when persisted JSON does not match the draft schema', () => {
    const job = createDraftJob(config, draftInput(), 'actor', 'request-001');
    writeFileSync(snapshotPath(config, job), JSON.stringify({ ...job, status: 'running' }), 'utf8');

    expectApiError(() => getDraftJob(config, job.id), 500, 'STORAGE_CORRUPT');
    expectApiError(
      () => createDraftJob(config, draftInput(), 'actor', 'retry-request'),
      500,
      'STORAGE_CORRUPT',
    );
  });

  it('fails closed when the idempotency record is corrupt', () => {
    createDraftJob(config, draftInput(), 'actor', 'request-001');
    const directory = path.join(home, 'jobs', '.idempotency');
    const fileName = readdirSync(directory)[0];
    writeFileSync(path.join(directory, fileName), '{not-json', 'utf8');

    expectApiError(
      () => createDraftJob(config, draftInput(), 'actor', 'retry-request'),
      500,
      'STORAGE_CORRUPT',
    );
  });

  it('detects a valid snapshot whose payload no longer matches its idempotency record', () => {
    const input = draftInput();
    const job = createDraftJob(config, input, 'actor', 'request-001');
    const tampered = { ...job, model: { ...job.model, modelId: 'tampered/model' } };
    writeFileSync(snapshotPath(config, job), JSON.stringify(tampered), 'utf8');

    expectApiError(
      () => createDraftJob(config, input, 'actor', 'retry-request'),
      500,
      'STORAGE_CORRUPT',
    );
  });

  it('sanitizes actor and request id in both embedded and append-only JSONL audits', () => {
    const job = createDraftJob(
      config,
      draftInput(),
      'local-user\n/home/private/token\u0000',
      'request-001\r\n/tmp/private',
    );
    const firstLine = auditLines(config, job)[0];
    expect(firstLine.actor).not.toContain('/home/private');
    expect(firstLine.actor).not.toContain('\n');
    expect(firstLine.actor).not.toContain('\u0000');
    expect(firstLine.requestId).not.toContain('/tmp/private');
    expect(firstLine.requestId).not.toContain('\r');
    expect(job.audit[0]).toEqual(firstLine);

    appendAudit(config, job.id, {
      ...job.audit[0],
      actor: 'service\noperator',
      requestId: 'request\u0000-002',
    });
    const lines = auditLines(config, job);
    expect(lines).toHaveLength(2);
    expect(lines[1].actor).toBe('service operator');
    expect(lines[1].requestId).toBe('request -002');
  });

  it('does not expose mutable core metadata across created jobs', () => {
    const firstInput = draftInput();
    const first = createDraftJob(config, firstInput, 'actor', 'request-001');
    first.coreSha256.types = '0'.repeat(64);

    const secondInput = draftInput();
    secondInput.idempotencyKey = 'idempotency-key-002';
    const second = createDraftJob(config, secondInput, 'actor', 'request-002');
    expect(second.coreSha256.types).toBe(CORE_SHA256.types);
  });
});
