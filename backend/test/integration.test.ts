import { existsSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import SwaggerParser from '@apidevtools/swagger-parser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeVramBreakdown,
  diagnoseOom,
  generateArtifacts,
  normalizeHfConfig,
  solveAutoHeal,
} from '../../src/core/index.js';
import { buildApp } from '../src/app.js';
import { coreMetadata } from '../src/adapters/core.js';
import { draftJobSnapshotSchema } from '../src/domain/jobs.js';
import { jobViewSchema } from '../src/responseSchemas.js';
import type { JobView } from '../src/orchestration/jobStore.js';
import { draftJobSchema } from '../src/schemas.js';
import { safeLog } from '../src/security/redaction.js';
import {
  TEST_TOKEN,
  analysisInput,
  createTestEnvironment,
  frozenGpu,
  frozenModel,
  hfConfig,
  seedDatasetFiles,
  seedModelConfig,
  telemetryFixture,
  type TestEnvironment,
} from './fixtures.js';

interface ApiData<T> {
  data: T;
  requestId: string;
}

interface ApiFailure {
  error: {
    code: string;
    message: string;
    requestId: string;
    details: Record<string, unknown>;
  };
}

interface ScannedDataset {
  root: string;
  files: Array<{ path: string; sizeBytes: number; type: string }>;
  totalBytes: number;
  truncated: boolean;
}

interface DatasetAllocation {
  splits: Record<'train' | 'validation' | 'test', string[]>;
  counts: Record<'train' | 'validation' | 'test', number>;
  tokenEstimate: { exact: false; method: 'bytes_div_4'; estimatedTokens: number };
}

function payload<T>(response: { payload: string }): T {
  return JSON.parse(response.payload) as T;
}

function expectSafeFailure(response: { statusCode: number; payload: string; headers: Record<string, unknown> }, status: number, code: string): ApiFailure {
  expect(response.statusCode, response.payload).toBe(status);
  expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  expect(response.payload).not.toContain(TEST_TOKEN);
  expect(response.payload).not.toContain('/home/');
  expect(response.payload).not.toContain('/tmp/');
  expect(response.payload).not.toMatch(/\bat\s+\S+:\d+:\d+/);
  const body = payload<ApiFailure>(response);
  expect(body.error).toMatchObject({ code, details: {} });
  expect(typeof body.error.message).toBe('string');
  expect(typeof body.error.requestId).toBe('string');
  expect(body.error.requestId).toBe(response.headers['x-request-id']);
  return body;
}

describe('D1 backend integration', () => {
  let environment: TestEnvironment;
  let app: FastifyInstance;

  beforeEach(async () => {
    environment = createTestEnvironment();
    app = await buildApp(environment.config);
  });

  afterEach(async () => {
    await app.close();
    rmSync(environment.root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function inject(options: InjectOptions) {
    return app.inject({
      method: 'POST',
      url: '/v1/analyze',
      headers: { authorization: environment.authorization, origin: environment.allowedOrigin },
      ...options,
    });
  }

  it('reports local health metadata and all thirteen frozen core hashes without authentication', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode, response.payload).toBe(200);
    const body = payload<ApiData<{
      status: string;
      serviceVersion: string;
      mode: string;
      coreVersion: string;
      coreSha256: Record<string, string>;
      capabilities: Record<string, boolean>;
    }>>(response);
    expect(body.data).toMatchObject({ status: 'ok', serviceVersion: '0.1.0', mode: 'local', ...coreMetadata });
    expect(Object.keys(body.data.coreSha256)).toHaveLength(13);
    for (const hash of Object.values(body.data.coreSha256)) expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(body.data.capabilities).toMatchObject({ analyze: true, draftJobs: true, training: true, repairApply: true, network: false });
    expect(body.requestId).toBe(response.headers['x-request-id']);
  });

  it('generates a parser-valid OpenAPI 3.1 document whose paths all exist', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/openapi.json' });
    expect(response.statusCode, response.payload).toBe(200);
    const document = payload<SwaggerParser['api']>(response);
    if (!('openapi' in document)) throw new Error('Expected an OpenAPI 3 document');
    expect(document.openapi).toMatch(/^3\.1\./);
    await expect(SwaggerParser.validate(document)).resolves.toBeDefined();
    expect(JSON.stringify(document)).not.toContain('_def');
    expect(JSON.stringify(document)).not.toContain('ZodObject');
    const paths = document.paths ?? {};
    const analyzeBody = paths['/v1/analyze']?.post?.requestBody;
    expect(analyzeBody).toBeDefined();
    expect(Object.keys(paths).sort()).toEqual([
      '/health',
      '/v1/analyze',
      '/v1/artifacts/preview',
      '/v1/datasets/allocate',
      '/v1/datasets/scan',
      '/v1/jobs',
      '/v1/jobs/{id}',
      '/v1/jobs/{id}/start',
      '/v1/jobs/{id}/cancel',
      '/v1/jobs/{id}/retry',
      '/v1/jobs/{id}/events',
      '/v1/jobs/{id}/artifacts',
      '/v1/jobs/{id}/artifacts/download',
      '/v1/repair/preview',
      '/v1/repair/apply',
      '/v1/models/parse',
      '/v1/telemetry/import',
      '/v1/telemetry/probe',
    ].sort());
    for (const [routePath, operations] of Object.entries(paths)) {
      if (operations === undefined) continue;
      for (const method of ['get', 'post'] as const) {
        if (operations[method] === undefined) continue;
        const probe = await app.inject({
          method: method.toUpperCase() as 'GET' | 'POST',
          url: routePath.replace('{id}', '00000000-0000-4000-8000-000000000000'),
          headers: { authorization: environment.authorization },
          payload: method === 'post' ? {} : undefined,
        });
        if (routePath.startsWith('/v1/jobs/{id}')) {
          const expected = routePath.endsWith('/retry') || routePath.endsWith('/download') ? 400 : 404;
          expect(probe.statusCode, `${method.toUpperCase()} ${routePath}: ${probe.payload}`).toBe(expected);
          continue;
        }
        if (routePath.startsWith('/v1/repair/')) {
          expect(probe.statusCode, `${method.toUpperCase()} ${routePath}: ${probe.payload}`).toBe(400);
          continue;
        }
        expect(probe.statusCode, `${method.toUpperCase()} ${routePath}: ${probe.payload}`).not.toBe(404);
      }
    }
  });

  it('returns exactly the frozen core compute, diagnosis, and Auto-Heal result for analysis', async () => {
    const input = {
      ...analysisInput(),
      oomLog: 'CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 8.00 GiB.',
    };
    const response = await inject({ payload: input });
    expect(response.statusCode, response.payload).toBe(200);
    const body = payload<ApiData<Record<string, unknown>>>(response);
    const breakdown = computeVramBreakdown(input.gpu, input.model, input.config);
    const diagnosis = diagnoseOom(input.oomLog, { breakdown });
    const previewPlan = solveAutoHeal(input.gpu, input.model, input.config, diagnosis);
    expect(body.data).toEqual({ breakdown, diagnosis, previewPlan, ...coreMetadata });
  });

  it('returns exactly the frozen core artifact content and breakdown', async () => {
    const input = analysisInput();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/artifacts/preview',
      headers: { authorization: environment.authorization },
      payload: input,
    });
    expect(response.statusCode, response.payload).toBe(200);
    const body = payload<ApiData<Record<string, unknown>>>(response);
    const breakdown = computeVramBreakdown(input.gpu, input.model, input.config);
    expect(body.data).toEqual({
      artifacts: generateArtifacts(input.model, input.gpu, input.config, breakdown),
      breakdown,
      ...coreMetadata,
    });
  });

  it('parses inline and rooted local model configs without network access', async () => {
    const model = frozenModel();
    const fetchMock = vi.fn<typeof fetch>(async () => { throw new Error('Unexpected fetch'); });
    await app.close();
    const localApp = await buildApp(environment.config, fetchMock);
    try {
      const inline = await localApp.inject({
        method: 'POST', url: '/v1/models/parse',
        headers: { authorization: environment.authorization },
        payload: { mode: 'local', content: JSON.stringify(hfConfig(model)), modelId: model.modelId },
      });
      expect(inline.statusCode, inline.payload).toBe(200);
      const inlineBody = payload<ApiData<{ model: unknown; source: string }>>(inline);
      expect(inlineBody.data).toEqual({ model: normalizeHfConfig(hfConfig(model), model.modelId), source: 'inline', ...coreMetadata });

      const filePath = seedModelConfig(environment.config, model);
      const localFile = await localApp.inject({
        method: 'POST', url: '/v1/models/parse',
        headers: { authorization: environment.authorization },
        payload: { mode: 'local', filePath, modelId: model.modelId },
      });
      expect(localFile.statusCode, localFile.payload).toBe(200);
      expect(payload<ApiData<{ model: unknown; source: string }>>(localFile).data).toEqual({
        model: normalizeHfConfig(hfConfig(model), model.modelId), source: 'local-file', ...coreMetadata,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await localApp.close();
    }
  });

  it('rejects invalid Hugging Face IDs, URLs, queries, extra slashes and disabled fetches without calling fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => { throw new Error('Unexpected fetch'); });
    await app.close();
    const networkApp = await buildApp(environment.config, fetchMock);
    const cases = [
      { repoId: 'owner', code: 'HF_REPO_INVALID' },
      { repoId: 'owner/repo/extra', code: 'HF_REPO_INVALID' },
      { repoId: 'https://huggingface.co/owner/repo', code: 'HF_REPO_INVALID' },
      { repoId: 'owner/repo?download=true', code: 'HF_REPO_INVALID' },
      { repoId: '../repo', code: 'HF_REPO_INVALID' },
      { repoId: 'owner/repo', allowNetwork: true, code: 'NETWORK_DISABLED' },
      { repoId: 'owner/repo', allowNetwork: false, code: 'NETWORK_DISABLED' },
    ];
    try {
      for (const testCase of cases) {
        const { code, ...input } = testCase;
        const response = await networkApp.inject({
          method: 'POST', url: '/v1/models/parse',
          headers: { authorization: environment.authorization },
          payload: { mode: 'huggingface', ...input },
        });
        const expectedStatus = code === 'NETWORK_DISABLED' ? 403 : 400;
        expectSafeFailure(response, expectedStatus, code);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      await networkApp.close();
    }
  });

  it('accepts the frozen probe sample with one-based sample indices as explicit mock data', async () => {
    const content = readFileSync(path.resolve(environment.config.repositoryRoot, 'python-probe/sample_rtx5050_telemetry.json'), 'utf8');
    const response = await inject({
      url: '/v1/telemetry/import',
      payload: { content, expectedGpuId: frozenGpu().id },
      headers: { authorization: environment.authorization, 'x-request-id': 'frozen-mock-sample' },
    });
    expect(response.statusCode, response.payload).toBe(200);
    expect(payload<ApiData<{ mock: boolean; calibrationRecorded: boolean }>>(response).data).toMatchObject({ mock: true, calibrationRecorded: false });
    expect(existsSync(path.join(environment.config.home, 'telemetry', 'frozen-mock-sample.json'))).toBe(false);
  });

  it('marks mock telemetry without persisting it and persists valid nonmock telemetry', async () => {
    const mock = telemetryFixture('mock-rtx5050/1.0.0');
    const mockResponse = await inject({
      url: '/v1/telemetry/import',
      payload: { content: JSON.stringify(mock) },
      headers: { authorization: environment.authorization, 'x-request-id': 'mock-import-request' },
    });
    expect(mockResponse.statusCode, mockResponse.payload).toBe(200);
    expect(payload<ApiData<{ mock: boolean; calibrationRecorded: boolean }>>(mockResponse).data).toMatchObject({ mock: true, calibrationRecorded: false });
    expect(existsSync(path.join(environment.config.home, 'telemetry', 'mock-import-request.json'))).toBe(false);

    const report = telemetryFixture();
    const realResponse = await inject({
      url: '/v1/telemetry/import',
      payload: { content: JSON.stringify(report), expectedGpuId: frozenGpu().id },
      headers: { authorization: environment.authorization, 'x-request-id': 'real-import-request' },
    });
    expect(realResponse.statusCode, realResponse.payload).toBe(200);
    expect(payload<ApiData<{ mock: boolean; calibrationRecorded: boolean; report: unknown }>>(realResponse).data).toMatchObject({
      mock: false, calibrationRecorded: true, report,
    });
    const telemetryDirectory = path.join(environment.config.home, 'telemetry');
    const files = readdirSync(telemetryDirectory);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f-]{36}\.json$/);
    expect(files[0]).not.toBe('real-import-request.json');
    expect(JSON.parse(readFileSync(path.join(telemetryDirectory, files[0] ?? ''), 'utf8')) as unknown).toEqual(report);
  });

  it('rejects a telemetry capacity mismatch beyond the 1e-9 epsilon', async () => {
    const report = telemetryFixture();
    report.gpu.totalCapacityGib += 2e-9;
    const response = await inject({
      url: '/v1/telemetry/import',
      payload: { content: JSON.stringify(report), expectedGpuId: frozenGpu().id },
    });
    expectSafeFailure(response, 422, 'TELEMETRY_GPU_MISMATCH');
  });

  it('scans an allowed dataset root and deterministically allocates the scan output', async () => {
    seedDatasetFiles(environment.config);
    const scanResponse = await inject({ url: '/v1/datasets/scan', payload: { path: 'fixture-dataset' } });
    expect(scanResponse.statusCode, scanResponse.payload).toBe(200);
    const scan = payload<ApiData<ScannedDataset>>(scanResponse).data;
    expect(scan.files.map((file) => file.path)).toEqual([
      'fixture-dataset/00.jsonl', 'fixture-dataset/01.jsonl', 'fixture-dataset/02.jsonl', 'fixture-dataset/03.jsonl',
    ]);
    expect(scan.totalBytes).toBe(scan.files.reduce((total, file) => total + file.sizeBytes, 0));
    expect(scan.truncated).toBe(false);

    const allocationInput = {
      files: scan.files.map(({ path: filePath, sizeBytes }) => ({ path: filePath, sizeBytes })),
      ratios: [0.5, 0.25, 0.25] as [number, number, number],
      seed: 'integration-seed',
    };
    const allocate = async () => {
      const response = await inject({ url: '/v1/datasets/allocate', payload: allocationInput });
      expect(response.statusCode, response.payload).toBe(200);
      return payload<ApiData<DatasetAllocation>>(response).data;
    };
    const first = await allocate();
    const second = await allocate();
    expect(first).toEqual(second);
    expect(first.counts).toEqual({ train: 2, validation: 1, test: 1 });
    expect(Object.values(first.splits).flat().sort()).toEqual(scan.files.map((file) => file.path).sort());
    expect(first.tokenEstimate).toEqual({
      exact: false,
      method: 'bytes_div_4',
      estimatedTokens: Math.ceil(scan.totalBytes / 4),
    });
  });

  it('creates, reads, and idempotently reuses immutable draft jobs', async () => {
    seedDatasetFiles(environment.config);
    const scanned = await inject({ url: '/v1/datasets/scan', payload: { root: 'datasets' } });
    expect(scanned.statusCode, scanned.payload).toBe(200);
    const scan = payload<ApiData<{ files: Array<{ path: string; sizeBytes: number }>; totalBytes: number }>>(scanned).data;
    const input = {
      ...analysisInput(),
      dataset: {
        scanRoot: scan.files[0]?.path.split('/')[0] ?? 'fixture-dataset',
        allocation: ['train', 'validation', 'test', 'train'] as Array<'train' | 'validation' | 'test'>,
        files: scan.files.map(({ path, sizeBytes }) => ({ path, sizeBytes })),
        tokenEstimate: { exact: false as const, method: 'bytes_div_4' as const, estimatedTokens: Math.ceil(scan.totalBytes / 4) },
      },
      idempotencyKey: 'draft-job-integration-key',
    };
    const parsedDraft = draftJobSchema.safeParse(input);
    expect(parsedDraft.success, JSON.stringify(parsedDraft)).toBe(true);
    const create = async () => inject({
      url: '/v1/jobs', payload: input,
      headers: { authorization: environment.authorization, 'idempotency-key': input.idempotencyKey },
    });
    const firstResponse = await create();
    expect(firstResponse.statusCode, firstResponse.payload).toBe(200);
    const first = jobViewSchema.parse(payload<ApiData<unknown>>(firstResponse).data);
    expect(first).toMatchObject({ status: 'draft', ...coreMetadata });
    const getResponse = await app.inject({
      method: 'GET', url: `/v1/jobs/${first.id}`,
      headers: { authorization: environment.authorization },
    });
    expect(getResponse.statusCode, getResponse.payload).toBe(200);
    expect(jobViewSchema.parse(payload<ApiData<unknown>>(getResponse).data)).toEqual(first);
    expect(payload<ApiData<JobView>>(getResponse).data).toEqual(first);
    const secondResponse = await create();
    expect(secondResponse.statusCode, secondResponse.payload).toBe(200);
    expect(jobViewSchema.parse(payload<ApiData<unknown>>(secondResponse).data)).toEqual(first);
    const stored = JSON.parse(readFileSync(path.join(environment.config.home, 'jobs', `${first.id}.json`), 'utf8')) as unknown;
    const storedDraft = draftJobSnapshotSchema.parse(stored);
    expect(storedDraft).toMatchObject({ id: first.id, status: 'draft', ...coreMetadata });
    expect(first).toMatchObject({ ...storedDraft, status: 'draft', attempts: [], audit: storedDraft.audit });
    expect(JSON.stringify(stored)).not.toContain(input.idempotencyKey);

    const changedResponse = await inject({
      url: '/v1/jobs',
      payload: { ...input, config: { ...input.config, batchSize: 2 } },
      headers: { authorization: environment.authorization, 'idempotency-key': input.idempotencyKey },
    });
    expectSafeFailure(changedResponse, 409, 'IDEMPOTENCY_CONFLICT');
    const missing = await app.inject({
      method: 'GET', url: '/v1/jobs/00000000-0000-4000-8000-000000000000',
      headers: { authorization: environment.authorization },
    });
    expectSafeFailure(missing, 404, 'JOB_NOT_FOUND');
  });

  it('enforces authentication and origin policy on protected routes and public routes', async () => {
    const jobUrl = '/v1/jobs/00000000-0000-4000-8000-000000000000';
    const noToken = await app.inject({ method: 'GET', url: jobUrl, headers: { 'x-request-id': 'unauthorized-request' } });
    const noTokenBody = expectSafeFailure(noToken, 401, 'UNAUTHORIZED');
    expect(noToken.headers['x-request-id']).toBe('unauthorized-request');
    expect(noTokenBody.error.requestId).toBe('unauthorized-request');
    const wrongToken = await app.inject({
      method: 'GET', url: jobUrl,
      headers: { authorization: `Bearer ${'x'.repeat(TEST_TOKEN.length)}` },
    });
    expectSafeFailure(wrongToken, 401, 'UNAUTHORIZED');
    const wrongScheme = await app.inject({
      method: 'GET', url: jobUrl,
      headers: { authorization: TEST_TOKEN },
    });
    expectSafeFailure(wrongScheme, 401, 'UNAUTHORIZED');
    const badOrigin = await app.inject({
      method: 'GET', url: '/health', headers: { origin: 'https://attacker.invalid' },
    });
    expectSafeFailure(badOrigin, 403, 'ORIGIN_NOT_ALLOWED');
  });

  it('handles allowed and denied CORS preflights', async () => {
    const allowed = await app.inject({
      method: 'OPTIONS', url: '/v1/jobs',
      headers: {
        origin: environment.allowedOrigin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type,idempotency-key,x-request-id',
      },
    });
    expect(allowed.statusCode, allowed.payload).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(environment.allowedOrigin);
    expect(allowed.headers['access-control-allow-methods']).toContain('POST');
    expect(allowed.headers['access-control-allow-headers']).toContain('idempotency-key');
    const denied = await app.inject({
      method: 'OPTIONS', url: '/v1/jobs',
      headers: { origin: 'https://attacker.invalid', 'access-control-request-method': 'POST' },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    expect(denied.payload).not.toContain(environment.authorization);
    expect(denied.payload).not.toContain(environment.config.token);
  });

  it('rejects malformed JSON and unknown fields with safe error envelopes', async () => {
    const malformed = await inject({
      payload: '{"gpu":', headers: { authorization: environment.authorization, 'content-type': 'application/json' },
    });
    expectSafeFailure(malformed, 400, 'MALFORMED_JSON');
    const unknown = await inject({ payload: { ...analysisInput(), unexpected: 'not-allowed' } });
    expectSafeFailure(unknown, 400, 'VALIDATION_ERROR');
  });

  it('returns a sanitized 413 and safe structured log above the configured body limit', async () => {
    const limited = createTestEnvironment({ bodyLimit: 128 });
    const limitedApp = await buildApp(limited.config);
    const warning = vi.spyOn(limitedApp.log, 'warn').mockImplementation(() => undefined);
    try {
      const response = await limitedApp.inject({
        method: 'POST', url: '/v1/analyze',
        headers: { authorization: limited.authorization, 'content-type': 'application/json' },
        payload: JSON.stringify({ padding: 'x'.repeat(2048), token: limited.config.token, path: limited.root }),
      });
      expectSafeFailure(response, 413, 'PAYLOAD_TOO_LARGE');
      expect(warning).toHaveBeenCalled();
      const logged = JSON.stringify(warning.mock.calls);
      expect(logged).not.toContain(limited.config.token);
      expect(logged).not.toContain(limited.root);
    } finally {
      await limitedApp.close();
      rmSync(limited.root, { recursive: true, force: true });
    }
  });

  it('propagates valid request IDs and replaces malformed or oversized IDs', async () => {
    const input = analysisInput();
    const supplied = 'request-id-0123456789';
    const valid = await inject({ payload: input, headers: { authorization: environment.authorization, 'x-request-id': supplied } });
    expect(valid.statusCode, valid.payload).toBe(200);
    expect(valid.headers['x-request-id']).toBe(supplied);
    expect(payload<ApiData<unknown>>(valid).requestId).toBe(supplied);

    for (const invalid of ['short', 'contains spaces', 'x'.repeat(65), '../escape']) {
      const response = await inject({ payload: input, headers: { authorization: environment.authorization, 'x-request-id': invalid } });
      expect(response.statusCode, response.payload).toBe(200);
      expect(response.headers['x-request-id']).not.toBe(invalid);
      expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9-]{8,64}$/);
      expect(payload<ApiData<unknown>>(response).requestId).toBe(response.headers['x-request-id']);
    }
  });

  it('rejects traversal, NUL, and symlink escapes outside dataset roots', async () => {
    seedDatasetFiles(environment.config);
    const outside = path.join(environment.root, 'outside.jsonl');
    writeFileSync(outside, '{"text":"outside"}\n', 'utf8');
    symlinkSync(outside, path.join(environment.config.datasetRoots[0] ?? '', 'escape.jsonl'));
    for (const [requestedPath, code] of [
      ['../outside.jsonl', 'PATH_INVALID'],
      ['/etc/passwd', 'PATH_INVALID'],
      ['bad\0path', 'PATH_INVALID'],
      ['escape.jsonl', 'PATH_OUTSIDE_ROOT'],
    ] as const) {
      const response = await inject({ url: '/v1/datasets/scan', payload: { path: requestedPath } });
      expectSafeFailure(response, 400, code);
      expect(response.payload).not.toContain(outside);
    }
  });

  it('sanitizes sensitive and absolute-path values in structured logs', () => {
    const log = safeLog({ requestId: 'safe-request', token: TEST_TOKEN, authorization: TEST_TOKEN, secret: 'hidden', path: environment.root });
    expect(log).toEqual({ requestId: 'safe-request', path: '[path]' });
    expect(JSON.stringify(log)).not.toContain(TEST_TOKEN);
    expect(JSON.stringify(log)).not.toContain(environment.root);
  });
});
