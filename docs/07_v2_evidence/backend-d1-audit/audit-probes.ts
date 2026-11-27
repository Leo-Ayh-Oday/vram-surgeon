import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildApp } from '../../../backend/src/app.js';
import { loadConfig } from '../../../backend/src/config.js';
import { executeTelemetryProbe } from '../../../backend/src/adapters/probe.js';
import type { ProbeRunner } from '../../../backend/src/adapters/probe.js';
import { fetchPublicModelConfig, safeModelFetch } from '../../../backend/src/security/network.js';
import { computeVramBreakdown, diagnoseOom, generateArtifacts, solveAutoHeal } from '../../../src/core/index.js';
import {
  analysisInput,
  createTestEnvironment,
  hfConfig,
  seedDatasetFiles,
  seedModelConfig,
  telemetryFixture,
} from '../../../backend/test/fixtures.js';

const repositoryRoot = path.resolve(import.meta.dirname, '../../..');
const evidenceDirectory = path.resolve(import.meta.dirname);
const SwaggerParser = createRequire(new URL('../../../backend/package.json', import.meta.url))('@apidevtools/swagger-parser') as {
  validate(document: unknown): Promise<unknown>;
};
const environment = createTestEnvironment();
const app = await buildApp(environment.config);
const address = await app.listen({ host: '127.0.0.1', port: 0 });
const base = address;
const authorization = environment.authorization;
const results: Array<Record<string, unknown>> = [];
const reproductions: Array<Record<string, unknown>> = [];
let sequence = 0;

function record(name: string, ok: boolean, evidence: Record<string, unknown> = {}): void {
  results.push({ name, ok, ...evidence });
}

function reproduce(id: string, confirmed: boolean, evidence: Record<string, unknown>): void {
  reproductions.push({ id, confirmed, ...evidence });
}

async function request(
  endpoint: string,
  options: {
    method?: 'GET' | 'POST' | 'OPTIONS';
    payload?: unknown;
    rawBody?: string;
    expected?: number;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers; text: string }> {
  const response = await fetch(`${base}${endpoint}`, {
    method: options.method ?? (options.payload === undefined && options.rawBody === undefined ? 'GET' : 'POST'),
    headers: {
      authorization,
      'content-type': 'application/json',
      ...options.headers,
    },
    ...(options.rawBody !== undefined
      ? { body: options.rawBody }
      : options.payload !== undefined
        ? { body: JSON.stringify(options.payload) }
        : {}),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body, headers: response.headers, text };
}

function dataOf<T>(response: { body: Record<string, unknown> }): T {
  return response.body.data as T;
}

try {
  const health = await request('/health', { expected: 200 });
  const healthData = dataOf<{ coreVersion: string; coreSha256: Record<string, string>; capabilities: Record<string, boolean> }>(health);
  record('GET /health', health.status === 200 && Object.keys(healthData.coreSha256).length === 13 && healthData.capabilities.training === false, {
    status: health.status,
    coreVersion: healthData.coreVersion,
    frozenHashCount: Object.keys(healthData.coreSha256).length,
  });

  const openApiResponse = await request('/v1/openapi.json', { expected: 200 });
  const openApi = openApiResponse.body;
  await SwaggerParser.validate(openApi);
  writeFileSync(path.join(evidenceDirectory, 'openapi.json'), `${JSON.stringify(openApi, null, 2)}\n`);
  const paths = openApi.paths as Record<string, Record<string, Record<string, unknown>>>;
  const analyzeResponses = paths['/v1/analyze']?.post?.responses as Record<string, Record<string, unknown>>;
  const responseContent = analyzeResponses?.['200']?.content as Record<string, Record<string, unknown>>;
  const responseSchema = responseContent?.['application/json']?.schema as { properties?: Record<string, unknown> };
  const dataSchema = responseSchema.properties?.data;
  record('GET /v1/openapi.json validates as OpenAPI 3.1', openApiResponse.status === 200 && openApi.openapi === '3.1.0', {
    status: openApiResponse.status,
    version: openApi.openapi,
    analyzeDataSchema: dataSchema,
  });

  const input = analysisInput();
  const analyze = await request('/v1/analyze', { payload: { ...input, oomLog: 'CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 8.00 GiB.' }, expected: 200 });
  const analyzeData = dataOf<Record<string, unknown>>(analyze);
  const expectedBreakdown = computeVramBreakdown(input.gpu, input.model, input.config);
  const expectedDiagnosis = diagnoseOom('CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 8.00 GiB.', { breakdown: expectedBreakdown });
  const expectedPlan = solveAutoHeal(input.gpu, input.model, input.config, expectedDiagnosis);
  record('POST /v1/analyze equals frozen core field-for-field', JSON.stringify(analyzeData.breakdown) === JSON.stringify(expectedBreakdown)
    && JSON.stringify(analyzeData.diagnosis) === JSON.stringify(expectedDiagnosis)
    && JSON.stringify(analyzeData.previewPlan) === JSON.stringify(expectedPlan), { status: analyze.status });

  const artifacts = await request('/v1/artifacts/preview', { payload: input, expected: 200 });
  const artifactsData = dataOf<Record<string, unknown>>(artifacts);
  record('POST /v1/artifacts/preview equals frozen core field-for-field', JSON.stringify(artifactsData.artifacts) === JSON.stringify(generateArtifacts(input.model, input.gpu, input.config, expectedBreakdown))
    && JSON.stringify(artifactsData.breakdown) === JSON.stringify(expectedBreakdown), { status: artifacts.status });

  const inlineModel = await request('/v1/models/parse', { payload: { mode: 'local', content: JSON.stringify(hfConfig()) }, expected: 200 });
  const localModelPath = seedModelConfig(environment.config);
  const localModel = await request('/v1/models/parse', { payload: { mode: 'local', filePath: localModelPath }, expected: 200 });
  const disabledNetwork = await request('/v1/models/parse', { payload: { mode: 'huggingface', repoId: 'Qwen/Qwen2.5-7B-Instruct', allowNetwork: true }, expected: 403 });
  record('POST /v1/models/parse local inline/file and disabled HF', inlineModel.status === 200 && localModel.status === 200
    && disabledNetwork.status === 403 && (disabledNetwork.body.error as { code?: string })?.code === 'NETWORK_DISABLED', {
    inline: inlineModel.status,
    localFile: localModel.status,
    disabledHf: disabledNetwork.status,
  });

  const sampleContent = readFileSync(path.join(repositoryRoot, 'python-probe/sample_rtx5050_telemetry.json'), 'utf8');
  const mockImport = await request('/v1/telemetry/import', {
    payload: { content: sampleContent, expectedGpuId: input.gpu.id },
    expected: 200,
    headers: { 'x-request-id': `audit-mock-${sequence++}` },
  });
  const mockData = dataOf<{ mock: boolean; calibrationRecorded: boolean }>(mockImport);
  const realReport = telemetryFixture();
  const realImport = await request('/v1/telemetry/import', {
    payload: { content: JSON.stringify(realReport), expectedGpuId: input.gpu.id },
    expected: 200,
    headers: { 'x-request-id': `audit-real-${sequence++}` },
  });
  const realData = dataOf<{ mock: boolean; calibrationRecorded: boolean }>(realImport);
  record('POST /v1/telemetry/import isolates mock and persists nonmock', mockData.mock === true && mockData.calibrationRecorded === false
    && realData.mock === false && realData.calibrationRecorded === true, { mock: mockData, real: realData });

  const realProbe = await request('/v1/telemetry/probe', { payload: { model: input.model, config: input.config, expectedGpuId: input.gpu.id }, expected: 503 });
  record('POST /v1/telemetry/probe is honestly unavailable without CUDA', realProbe.status === 503
    && (realProbe.body.error as { code?: string })?.code === 'PROBE_UNAVAILABLE', { status: realProbe.status, body: realProbe.body });

  seedDatasetFiles(environment.config);
  const scan = await request('/v1/datasets/scan', { payload: { root: 'datasets' }, expected: 200 });
  const scanData = dataOf<{ files: Array<{ path: string; sizeBytes: number }>; totalBytes: number }>(scan);
  const allocationFiles = scanData.files.map(({ path: filePath, sizeBytes }) => ({ path: filePath, sizeBytes }));
  const allocation = await request('/v1/datasets/allocate', { payload: { files: allocationFiles, ratios: [0.5, 0.25, 0.25], seed: 'audit' }, expected: 200 });
  const allocationData = dataOf<{ tokenEstimate: { exact: boolean; method: string; estimatedTokens: number } }>(allocation);
  record('POST /v1/datasets/scan and allocate', scanData.files.length === 4 && allocationData.tokenEstimate.exact === false
    && allocationData.tokenEstimate.method === 'bytes_div_4'
    && allocationData.tokenEstimate.estimatedTokens === Math.ceil(scanData.totalBytes / 4), { fileCount: scanData.files.length, tokenEstimate: allocationData.tokenEstimate });

  const draft = {
    ...input,
    dataset: {
      scanRoot: 'fixture-dataset',
      allocation: scanData.files.map((_, index) => index < 2 ? 'train' : index === 2 ? 'validation' : 'test'),
      files: allocationFiles,
      tokenEstimate: allocationData.tokenEstimate,
    },
    idempotencyKey: 'audit-draft-idempotency-key',
  };
  const created = await request('/v1/jobs', { payload: draft, expected: 200 });
  const job = dataOf<{ id: string; status: string; coreVersion: string }>(created);
  const fetched = await request(`/v1/jobs/${job.id}`, { expected: 200 });
  const repeated = await request('/v1/jobs', { payload: draft, expected: 200 });
  const repeatedJob = dataOf<{ id: string }>(repeated);
  record('POST/GET /v1/jobs creates and reuses immutable draft', job.status === 'draft' && fetched.status === 200 && repeatedJob.id === job.id, { jobId: job.id, repeatedJobId: repeatedJob.id });

  const concurrent = await Promise.all(Array.from({ length: 8 }, () => request('/v1/jobs', {
    payload: { ...draft, idempotencyKey: 'audit-concurrent-idempotency-key' },
    expected: 200,
  })));
  const concurrentIds = new Set(concurrent.map((response) => dataOf<{ id: string }>(response).id));
  record('Concurrent duplicate job creation is idempotent', concurrentIds.size === 1 && concurrent.every((response) => response.status === 200), { uniqueJobIds: concurrentIds.size });

  const unauthorized = await request('/v1/analyze', { payload: input, headers: { authorization: '' }, expected: 401 });
  const badOrigin = await request('/health', { headers: { origin: 'https://attacker.invalid' }, expected: 403 });
  const preflight = await request('/v1/jobs', {
    method: 'OPTIONS',
    headers: { origin: environment.allowedOrigin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
    expected: 204,
  });
  record('Token, Origin, and CORS preflight gates', unauthorized.status === 401 && badOrigin.status === 403 && preflight.status === 204
    && preflight.headers.get('access-control-allow-origin') === environment.allowedOrigin, { unauthorized: unauthorized.status, badOrigin: badOrigin.status, preflight: preflight.status });

  const outsideFile = path.join(environment.root, 'outside.jsonl');
  writeFileSync(outsideFile, '{"private":true}\n');
  symlinkSync(outsideFile, path.join(environment.config.datasetRoots[0] ?? '', 'audit-escape.jsonl'));
  const traversal = await request('/v1/datasets/scan', { payload: { path: '../outside.jsonl' }, expected: 400 });
  const symlinkEscape = await request('/v1/datasets/scan', { payload: { path: 'audit-escape.jsonl' }, expected: 400 });
  const nulPath = await request('/v1/datasets/scan', { payload: { path: 'bad\0path' }, expected: 400 });
  record('Traversal, symlink escape, and NUL path gates', traversal.status === 400 && symlinkEscape.status === 400 && nulPath.status === 400
    && !symlinkEscape.text.includes(outsideFile), { traversal: traversal.status, symlink: symlinkEscape.status, nul: nulPath.status });

  const malformed = await fetch(`${base}/v1/analyze`, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: '{"gpu":',
  });
  const unknownField = await request('/v1/analyze', { payload: { ...input, unexpected: true }, expected: 400 });
  const wrongMediaType = await fetch(`${base}/v1/analyze`, {
    method: 'POST',
    headers: { authorization, 'content-type': 'text/plain' },
    body: '{}',
  });
  record('Malformed JSON, strict schema, and media type gates', malformed.status === 400 && unknownField.status === 400
    && (wrongMediaType.status === 400 || wrongMediaType.status === 415), {
    malformed: malformed.status,
    unknownField: unknownField.status,
    wrongMediaType: wrongMediaType.status,
  });

  const limited = createTestEnvironment({ bodyLimit: 128 });
  const limitedApp = await buildApp(limited.config);
  try {
    const oversized = await limitedApp.inject({
      method: 'POST',
      url: '/v1/analyze',
      headers: { authorization: limited.authorization, 'content-type': 'application/json' },
      payload: JSON.stringify({ padding: 'x'.repeat(2048), token: limited.config.token, path: limited.root }),
    });
    record('Request body byte limit and error redaction', oversized.statusCode === 413 && !oversized.payload.includes(limited.config.token)
      && !oversized.payload.includes(limited.root), { status: oversized.statusCode });
  } finally {
    await limitedApp.close();
    rmSync(limited.root, { recursive: true, force: true });
  }

  const nestedDepth = 20_000;
  const rawDepthBody = `${JSON.stringify(input).slice(0, -1)},"extra":${'['.repeat(nestedDepth)}0${']'.repeat(nestedDepth)}}`;
  const deepJson = await request('/v1/analyze', { rawBody: rawDepthBody, expected: 400 });
  const deepCode = (deepJson.body.error as { code?: string })?.code;
  reproduce('D1-A06', deepJson.status === 400 && deepCode === 'VALIDATION_ERROR', {
    status: deepJson.status,
    code: deepCode,
    nestingDepth: nestedDepth,
    requestBytes: Buffer.byteLength(rawDepthBody),
    interpretation: 'JSON parsing succeeded and reached schema validation; no depth-specific rejection exists.',
  });

  const tccReport = telemetryFixture();
  tccReport.os = { platform: 'windows', osEnv: 'linux_headless', displayAttached: true, driverModel: 'tcc' };
  const tccImport = await request('/v1/telemetry/import', {
    payload: { content: JSON.stringify(tccReport), expectedGpuId: input.gpu.id },
    headers: { 'x-request-id': `audit-tcc-${sequence++}` },
  });
  const tccData = dataOf<{ calibrationRecorded: boolean }>(tccImport);
  reproduce('D1-A01', tccImport.status === 200 && tccData.calibrationRecorded === true, { status: tccImport.status, calibrationRecorded: tccData.calibrationRecorded, os: tccReport.os });

  const nonCudaReport = telemetryFixture();
  nonCudaReport.torch.cudaAvailable = false;
  nonCudaReport.samples[0].deviceFreeGib = 1_000_000;
  const nonCudaImport = await request('/v1/telemetry/import', {
    payload: { content: JSON.stringify(nonCudaReport), expectedGpuId: input.gpu.id },
    headers: { 'x-request-id': `audit-noncuda-${sequence++}` },
  });
  const nonCudaData = dataOf<{ calibrationRecorded: boolean }>(nonCudaImport);
  reproduce('D1-A02', nonCudaImport.status === 200 && nonCudaData.calibrationRecorded === true, {
    status: nonCudaImport.status,
    calibrationRecorded: nonCudaData.calibrationRecorded,
    cudaAvailable: nonCudaReport.torch.cudaAvailable,
    deviceFreeGib: nonCudaReport.samples[0].deviceFreeGib,
    totalCapacityGib: nonCudaReport.gpu.totalCapacityGib,
  });

  const jobPath = path.join(environment.config.home, 'jobs', `${job.id}.json`);
  const tamperedJob = JSON.parse(readFileSync(jobPath, 'utf8')) as Record<string, unknown>;
  tamperedJob.coreVersion = 'tampered-version';
  tamperedJob.coreSha256 = { ...(tamperedJob.coreSha256 as Record<string, string>), types: '0'.repeat(64) };
  tamperedJob.audit = [{ ...(tamperedJob.audit as Array<Record<string, unknown>>)[0], coreSha256: { ...((tamperedJob.audit as Array<Record<string, unknown>>)[0]?.coreSha256 as Record<string, string>), types: '0'.repeat(64) } }];
  writeFileSync(jobPath, JSON.stringify(tamperedJob));
  const tamperedRead = await request(`/v1/jobs/${job.id}`);
  const tamperedData = dataOf<{ coreVersion: string; coreSha256: Record<string, string> }>(tamperedRead);
  reproduce('D1-A03', tamperedRead.status === 200 && tamperedData.coreVersion === 'tampered-version'
    && tamperedData.coreSha256.types === '0'.repeat(64), { status: tamperedRead.status, returnedCoreVersion: tamperedData.coreVersion, returnedTypesSha: tamperedData.coreSha256.types });

  const auditJobResponse = await request('/v1/jobs', { payload: { ...draft, idempotencyKey: 'audit-corrupt-audit-key' }, expected: 200 });
  const auditJob = dataOf<{ id: string }>(auditJobResponse);
  const auditPath = path.join(environment.config.home, 'jobs', `${auditJob.id}.audit.jsonl`);
  writeFileSync(auditPath, '{not-json\n');
  const corruptAuditRead = await request(`/v1/jobs/${auditJob.id}`);
  reproduce('D1-A03', corruptAuditRead.status === 200, { case: 'corrupt-jsonl-audit', status: corruptAuditRead.status, auditPathRedacted: true });

  const collisionId = 'audit-telemetry-collision';
  const firstCollision = telemetryFixture();
  firstCollision.capturedAtUtc = '2026-11-27T10:00:00.000Z';
  const secondCollision = telemetryFixture();
  secondCollision.capturedAtUtc = '2026-11-27T11:00:00.000Z';
  await request('/v1/telemetry/import', { payload: { content: JSON.stringify(firstCollision), expectedGpuId: input.gpu.id }, headers: { 'x-request-id': collisionId }, expected: 200 });
  await request('/v1/telemetry/import', { payload: { content: JSON.stringify(secondCollision), expectedGpuId: input.gpu.id }, headers: { 'x-request-id': collisionId }, expected: 200 });
  const collisionStored = JSON.parse(readFileSync(path.join(environment.config.home, 'telemetry', `${collisionId}.json`), 'utf8')) as { capturedAtUtc?: string };
  reproduce('D1-A09', collisionStored.capturedAtUtc === secondCollision.capturedAtUtc, { requestId: collisionId, firstTimestamp: firstCollision.capturedAtUtc, finalTimestamp: collisionStored.capturedAtUtc });

  const homeLink = path.join(environment.root, 'home-link-to-source');
  symlinkSync(path.join(repositoryRoot, 'src/core'), homeLink, 'dir');
  let canonicalHome: string | undefined;
  let canonicalError: string | undefined;
  try {
    const linkedConfig = loadConfig({
      HOST: '127.0.0.1',
      PORT: '4178',
      VRAM_SURGEON_TOKEN: environment.config.token,
      VRAM_SURGEON_HOME: homeLink,
      VRAM_SURGEON_WORKSPACE_ROOT: path.join(environment.root, 'linked-workspace'),
      VRAM_SURGEON_DATASET_ROOTS: path.join(environment.root, 'linked-datasets'),
      VRAM_SURGEON_MODEL_ROOTS: path.join(environment.root, 'linked-models'),
      VRAM_SURGEON_OUTPUT_ROOT: path.join(environment.root, 'linked-output'),
      VRAM_SURGEON_ARTIFACT_ROOT: path.join(environment.root, 'linked-artifacts'),
    });
    canonicalHome = linkedConfig.home;
  } catch (error) {
    canonicalError = (error as Error).message;
  }
  reproduce('D1-A07', canonicalHome === path.join(repositoryRoot, 'src/core'), { accepted: canonicalHome !== undefined, canonicalHomeRedacted: canonicalHome?.startsWith(repositoryRoot) ?? false, error: canonicalError });

  let spacedPythonError: string | undefined;
  try {
    loadConfig({
      HOST: '127.0.0.1',
      PORT: '4178',
      VRAM_SURGEON_TOKEN: environment.config.token,
      VRAM_SURGEON_HOME: path.join(environment.root, 'space-home'),
      VRAM_SURGEON_WORKSPACE_ROOT: path.join(environment.root, 'space-workspace'),
      VRAM_SURGEON_DATASET_ROOTS: path.join(environment.root, 'space-datasets'),
      VRAM_SURGEON_MODEL_ROOTS: path.join(environment.root, 'space-models'),
      VRAM_SURGEON_OUTPUT_ROOT: path.join(environment.root, 'space-output'),
      VRAM_SURGEON_ARTIFACT_ROOT: path.join(environment.root, 'space-artifacts'),
      VRAM_SURGEON_PROBE_PYTHON: 'C:\\Program Files\\Python311\\python.exe',
    });
  } catch (error) {
    spacedPythonError = (error as Error).message;
  }
  reproduce('D1-A05', spacedPythonError === 'PROBE_PYTHON_INVALID', { configuredPathRedacted: true, error: spacedPythonError });

  const probesDirectory = path.join(environment.config.artifactRoot, 'probes');
  rmSync(probesDirectory, { recursive: true, force: true });
  const outsideProbeDirectory = path.join(environment.root, 'outside-probe-output');
  mkdirSync(outsideProbeDirectory);
  symlinkSync(outsideProbeDirectory, probesDirectory, 'dir');
  let escapedOutput: string | undefined;
  const writingRunner: ProbeRunner = async (_executable, args) => {
    const outputIndex = args.indexOf('--output');
    const output = args[outputIndex + 1];
    if (output === undefined) throw new Error('Missing output');
    escapedOutput = output;
    writeFileSync(output, '{}');
    return { stdout: '{}', stderr: '', exitCode: 0, signal: null };
  };
  await executeTelemetryProbe(environment.config, input.model, input.config, '.', false, writingRunner);
  reproduce('D1-A08', escapedOutput !== undefined && realpathSync(path.dirname(escapedOutput)) === outsideProbeDirectory, {
    outputEscapedArtifactRoot: escapedOutput !== undefined && realpathSync(path.dirname(escapedOutput)) === outsideProbeDirectory,
    absolutePathsRedacted: true,
  });

  const mirrorUrls: string[] = [];
  const mirrorFetch = async (url: string): Promise<Response> => {
    mirrorUrls.push(url);
    if (mirrorUrls.length === 1) return new Response(null, { status: 302, headers: { location: 'https://hf-mirror.com/Qwen/Qwen2.5-7B-Instruct/resolve/main/config.json' } });
    return Response.json(hfConfig());
  };
  await safeModelFetch(mirrorFetch)('https://huggingface.co/Qwen/Qwen2.5-7B-Instruct/resolve/main/config.json', {});
  reproduce('D1-A10', mirrorUrls.length === 2 && mirrorUrls[1]?.startsWith('https://hf-mirror.com/') === true, { requests: mirrorUrls.length, mirrorAllowedWithoutConfig: true });

  const oversizedNetworkConfig = { ...hfConfig(), padding: 'x'.repeat(5 * 1024 * 1024) };
  let networkResponseBytes = 0;
  const oversizedNetworkFetch = async (): Promise<Response> => {
    const body = JSON.stringify(oversizedNetworkConfig);
    networkResponseBytes = Buffer.byteLength(body);
    return Response.json(oversizedNetworkConfig);
  };
  const oversizedNetworkModel = await fetchPublicModelConfig('Qwen/Qwen2.5-7B-Instruct', oversizedNetworkFetch);
  reproduce('D1-A10', networkResponseBytes > 3 * 1024 * 1024 && oversizedNetworkModel.model_id === undefined, { responseBytes: networkResponseBytes, parsedSuccessfully: true });

  reproduce('D1-A11', JSON.stringify(dataSchema) === '{}', { analyzeResponseDataSchema: dataSchema });

  const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'backend/package.json'), 'utf8')) as { dependencies?: Record<string, string> };
  reproduce('D1-A12', packageJson.dependencies?.zod?.startsWith('^3.') === true, {
    declaredZodRange: packageJson.dependencies?.zod,
    advisory: 'GHSA-mrhx-c7xc-m3w5',
    reachableUnconstrainedArray: 'draftJobObjectSchema.dataset.allocation has min(1) but no max before superRefine',
    mitigation: 'Bearer token and 3 MiB body limit reduce exposure but do not provide the advisory-required collection bound.',
  });

  record('Audit probe execution completed', true, { realHttpBase: base, resultCount: results.length, reproductionCount: reproductions.length });
} catch (error) {
  record('Audit probe execution completed', false, { error: (error as Error).message });
  process.exitCode = 1;
} finally {
  await app.close();
  rmSync(environment.root, { recursive: true, force: true });
  const summary = {
    auditedAtUtc: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    realHttp: true,
    temporaryStorage: true,
    results,
    reproductions,
  };
  writeFileSync(path.join(evidenceDirectory, 'audit-results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`Audit gates: ${results.filter((result) => result.ok === true).length}/${results.length} passed; finding reproductions: ${reproductions.filter((result) => result.confirmed === true).length}/${reproductions.length} confirmed.\n`);
}
