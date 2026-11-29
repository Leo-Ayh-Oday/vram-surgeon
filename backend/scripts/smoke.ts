import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import SwaggerParser from '@apidevtools/swagger-parser';
import type { OpenAPI } from 'openapi-types';
import { analysisInput, createTestEnvironment, hfConfig, seedDatasetFiles, seedModelConfig, telemetryFixture } from '../test/fixtures.js';

const evidence = path.resolve(process.argv[2] ?? 'docs/07_v2_evidence/backend-d1');
mkdirSync(evidence, { recursive: true });
const environment = createTestEnvironment();
const port = 4178;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['dist/server.js'], {
  cwd: path.resolve(import.meta.dirname, '..'),
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    VRAM_SURGEON_HOME: environment.config.home,
    VRAM_SURGEON_DATASET_ROOTS: environment.config.datasetRoots.join(path.delimiter),
    VRAM_SURGEON_MODEL_ROOTS: environment.config.modelRoots.join(path.delimiter),
    VRAM_SURGEON_WORKSPACE_ROOT: environment.config.workspaceRoot,
    VRAM_SURGEON_OUTPUT_ROOT: environment.config.outputRoot,
    VRAM_SURGEON_ARTIFACT_ROOT: environment.config.artifactRoot,
    VRAM_SURGEON_TOKEN: environment.config.token,
    VRAM_SURGEON_CORS_ORIGINS: environment.allowedOrigin,
    VRAM_SURGEON_HF_ALLOW_NETWORK: 'false',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (chunk: Buffer) => { serverLog += chunk.toString(); });
server.stderr.on('data', (chunk: Buffer) => { serverLog += chunk.toString(); });
const results: Array<{ endpoint: string; status: number; ok: boolean; code?: string }> = [];

async function request(endpoint: string, payload?: unknown, expected = 200): Promise<Record<string, unknown>> {
  const response = await fetch(`${base}${endpoint}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${environment.config.token}`, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  const body = await response.json() as Record<string, unknown>;
  const error = body.error as { code?: string } | undefined;
  results.push({ endpoint, status: response.status, ok: response.status === expected, code: error?.code });
  if (response.status !== expected) throw new Error(`${endpoint}: expected ${expected}, received ${response.status}`);
  return body;
}

try {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) break;
    } catch { /* wait for listener */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await request('/health');
  const openApi = await request('/v1/openapi.json');
  await SwaggerParser.validate(JSON.parse(JSON.stringify(openApi)) as OpenAPI.Document);
  writeFileSync(path.join(evidence, 'openapi.json'), `${JSON.stringify(openApi, null, 2)}\n`);
  const input = analysisInput();
  await request('/v1/analyze', input);
  await request('/v1/artifacts/preview', input);
  await request('/v1/models/parse', { mode: 'local', content: JSON.stringify(hfConfig()) });
  const localPath = seedModelConfig(environment.config);
  await request('/v1/models/parse', { mode: 'local', filePath: localPath });
  await request('/v1/models/parse', { mode: 'huggingface', repoId: 'Qwen/Qwen2.5-7B-Instruct', allowNetwork: true }, 403);
  await request('/v1/telemetry/import', { content: readFileSync(path.resolve(environment.config.repositoryRoot, 'python-probe/sample_rtx5050_telemetry.json'), 'utf8'), expectedGpuId: input.gpu.id });
  await request('/v1/telemetry/import', { content: JSON.stringify(telemetryFixture()), expectedGpuId: input.gpu.id });
  await request('/v1/telemetry/probe', { model: input.model, config: input.config, expectedGpuId: input.gpu.id }, 503);
  seedDatasetFiles(environment.config);
  const scan = await request('/v1/datasets/scan', { root: 'datasets' });
  const scanData = scan.data as { files: Array<{ path: string; sizeBytes: number }>; totalBytes: number };
  const allocationFiles = scanData.files.map(({ path: filePath, sizeBytes }) => ({ path: filePath, sizeBytes }));
  await request('/v1/datasets/allocate', { files: allocationFiles, ratios: [0.5, 0.25, 0.25], seed: 'smoke' });
  const draft = {
    ...input,
    dataset: {
      scanRoot: 'fixture-dataset',
      allocation: scanData.files.map((_, index) => index < 2 ? 'train' : index === 2 ? 'validation' : 'test'),
      files: allocationFiles,
      tokenEstimate: { exact: false, method: 'bytes_div_4', estimatedTokens: Math.ceil(scanData.totalBytes / 4) },
    },
    idempotencyKey: 'smoke-idempotency-key-001',
  };
  const created = await request('/v1/jobs', draft);
  const job = created.data as { id: string };
  await request(`/v1/jobs/${job.id}`);
  writeFileSync(path.join(evidence, 'smoke-results.json'), `${JSON.stringify({ node: process.version, openapi: '3.1.0', realProbe: 'PENDING_UNAVAILABLE_503', results }, null, 2)}\n`);
  process.stdout.write(`D1 smoke: ${results.length} requests passed; real GPU probe unavailable (expected 503).\n`);
} finally {
  server.kill('SIGTERM');
  await new Promise<void>((resolve) => server.once('exit', () => resolve()));
  writeFileSync(path.join(evidence, 'server.log'), serverLog.replaceAll(environment.config.token, '[redacted]'));
  rmSync(environment.root, { recursive: true, force: true });
}
