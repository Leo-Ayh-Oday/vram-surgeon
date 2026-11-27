import Fastify from 'fastify';
import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Config } from './config.js';
import { authenticate, verifyOrigin } from './http/auth.js';
import { errorHandler } from './http/errors.js';
import { analysisInputSchema, artifactPreviewSchema, artifactDownloadSchema, artifactQuerySchema, datasetAllocateSchema, datasetScanSchema, draftJobSchema, jobIdParamsSchema, modelParseSchema, probeSchema, repairApplySchema, repairPreviewSchema, retryJobSchema, telemetryImportSchema } from './schemas.js';
import { analyze, previewArtifacts } from './domain/analysis.js';
import { parseModel } from './domain/models.js';
import { importTelemetry, probeTelemetry } from './domain/telemetry.js';
import { scanDatasets, allocateDataset } from './domain/datasets.js';
import { createDraftJob } from './domain/jobs.js';
import { readAttemptArtifact } from './domain/artifacts.js';
import { coreMetadata } from './adapters/core.js';
import { EventBus } from './orchestration/events.js';
import { EventStore } from './orchestration/eventStore.js';
import { JobStore } from './orchestration/jobStore.js';
import { JobCoordinator } from './orchestration/coordinator.js';
import type { TrainingRunner } from './orchestration/runner/processRunner.js';
import { streamJobEvents, SseRegistry } from './http/sse.js';
import { acquireHomeLock } from './orchestration/instanceLock.js';
import { assertJsonDepth, assertParsedJsonDepth } from './security/jsonDepth.js';
import { ApiError } from './http/errors.js';
import { healthResponseSchema, responseDataSchemas } from './responseSchemas.js';

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }) as Record<string, unknown>;
}

export async function buildApp(config: Config, fetchImplementation?: typeof fetch, runner?: TrainingRunner) {
  const app = Fastify({
    bodyLimit: config.bodyLimit,
    ajv: { customOptions: { removeAdditional: false } },
    genReqId: (request) => {
      const supplied = request.headers['x-request-id'];
      return typeof supplied === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(supplied) ? supplied : randomUUID();
    },
    logger: false,
  });
  const homeLock = acquireHomeLock(config.home);
  app.decorate('config', config);
  app.addHook('preParsing', async (_request, _reply, payload) => {
    if (typeof payload !== 'string') return payload;
    try { assertJsonDepth(payload); } catch { throw new ApiError(400, 'JSON_DEPTH_EXCEEDED', 'JSON nesting exceeds the allowed depth.'); }
    return payload;
  });
  app.addHook('preValidation', async (request) => {
    try { assertParsedJsonDepth(request.body); } catch { throw new ApiError(400, 'JSON_DEPTH_EXCEEDED', 'JSON nesting exceeds the allowed depth.'); }
  });
  app.addHook('onRequest', verifyOrigin(config));
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-request-id', String(reply.request.id));
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    return payload;
  });
  await app.register(cors, {
    origin: (origin, callback) => callback(null, origin !== undefined && config.corsOrigins.includes(origin)),
    credentials: false,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'x-request-id', 'idempotency-key', 'last-event-id'],
  });
  app.setErrorHandler((error, request, reply) => errorHandler(error, request, reply, config));
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'VRAM Surgeon Backend', version: '0.1.0', description: 'Local preparation, training orchestration, repair and artifact API' },
      servers: [{ url: `http://${config.host}:${config.port}` }],
      components: { securitySchemes: { localToken: { type: 'http', scheme: 'bearer', bearerFormat: 'token' } } },
    },
    transform: (schemaObject) => schemaObject,
  });

  app.get('/health', { schema: { summary: 'Service health', response: { 200: jsonSchema(z.object({ data: healthResponseSchema, requestId: z.string() })) } } }, async (request) => ({
    data: {
      status: 'ok', serviceVersion: '0.1.0', mode: 'local', ...coreMetadata,
      capabilities: { analyze: true, modelParse: true, telemetryImport: true, telemetryProbe: true, datasetScan: true, datasetAllocate: true, artifactPreview: true, draftJobs: true, training: true, repairApply: true, sse: true, artifactDownload: true, network: config.hfNetworkAllowed },
    }, requestId: request.id,
  }));

  app.get('/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  const secure = { preHandler: authenticate(config) };
  const route = (name: keyof typeof responseDataSchemas) => ({
    ...secure,
    schema: {
      operationId: name,
      tags: ['D1'],
      security: [{ localToken: [] }],
      response: { 200: jsonSchema(z.object({ data: responseDataSchemas[name], requestId: z.string() })) },
    },
  });

  const executionRoute = (name: keyof typeof responseDataSchemas) => ({
    ...secure,
    schema: {
      operationId: name,
      tags: ['D2'],
      security: [{ localToken: [] }],
      response: { 200: jsonSchema(z.object({ data: responseDataSchemas[name], requestId: z.string() })) },
    },
  });
  const eventBus = new EventBus(256, config.sseQueueMaxBytes);
  const eventStore = new EventStore(config, eventBus);
  const sseRegistry = new SseRegistry(config.sseMaxConnections);
  const jobStore = new JobStore(config, eventBus, eventStore);
  const coordinator = new JobCoordinator(config, jobStore, eventBus, runner, homeLock.instanceId);
  app.addHook('onClose', async () => {
    try { await coordinator.close(); } finally { sseRegistry.closeAll(); homeLock.release(); }
  });

  app.post('/v1/analyze', { ...route('analyze'), schema: { ...route('analyze').schema, summary: 'Analyze VRAM and preview Auto-Heal', body: jsonSchema(analysisInputSchema) } }, async (request) => ({ data: analyze(analysisInputSchema.parse(request.body)), requestId: request.id }));
  app.post('/v1/models/parse', { ...route('parseModel'), schema: { ...route('parseModel').schema, summary: 'Parse local or public Hugging Face config', body: jsonSchema(modelParseSchema) } }, async (request) => ({ data: await parseModel(config, modelParseSchema.parse(request.body), fetchImplementation), requestId: request.id }));
  app.post('/v1/telemetry/import', { ...route('importTelemetry'), schema: { ...route('importTelemetry').schema, summary: 'Validate and import telemetry JSON', body: jsonSchema(telemetryImportSchema) } }, async (request) => ({ data: importTelemetry(config, telemetryImportSchema.parse(request.body), request.id), requestId: request.id }));
  app.post('/v1/telemetry/probe', { ...route('probeTelemetry'), schema: { ...route('probeTelemetry').schema, summary: 'Run the real local GPU probe', body: jsonSchema(probeSchema) } }, async (request) => ({ data: await probeTelemetry(config, probeSchema.parse(request.body), request.id), requestId: request.id }));
  app.post('/v1/datasets/scan', { ...route('scanDataset'), schema: { ...route('scanDataset').schema, summary: 'Scan an allowed dataset root', body: jsonSchema(datasetScanSchema) } }, async (request) => ({ data: scanDatasets(config, datasetScanSchema.parse(request.body)), requestId: request.id }));
  app.post('/v1/datasets/allocate', { ...route('allocateDataset'), schema: { ...route('allocateDataset').schema, summary: 'Allocate dataset files deterministically', body: jsonSchema(datasetAllocateSchema) } }, async (request) => ({ data: allocateDataset(datasetAllocateSchema.parse(request.body)), requestId: request.id }));
  app.post('/v1/artifacts/preview', { ...route('previewArtifacts'), schema: { ...route('previewArtifacts').schema, summary: 'Generate core artifacts without training', body: jsonSchema(artifactPreviewSchema) } }, async (request) => ({ data: previewArtifacts(artifactPreviewSchema.parse(request.body)), requestId: request.id }));
  app.post('/v1/jobs', { ...route('createDraftJob'), schema: { ...route('createDraftJob').schema, summary: 'Create an immutable draft job', body: jsonSchema(draftJobSchema) } }, async (request) => {
    const draft = createDraftJob(config, draftJobSchema.parse(request.body), 'local-token', request.id);
    return { data: coordinator.view(draft.id), requestId: request.id };
  });
  app.get('/v1/jobs/:id', { ...route('getDraftJob'), schema: { ...route('getDraftJob').schema, summary: 'Read job state and attempts', params: jsonSchema(jobIdParamsSchema) } }, async (request) => ({ data: coordinator.view(jobIdParamsSchema.parse(request.params).id), requestId: request.id }));

  app.post('/v1/jobs/:id/start', { ...executionRoute('startJob'), schema: { ...executionRoute('startJob').schema, summary: 'Validate and start a frozen training job', params: jsonSchema(jobIdParamsSchema) } }, async (request) => ({ data: coordinator.start(jobIdParamsSchema.parse(request.params).id, request.id), requestId: request.id }));
  app.post('/v1/jobs/:id/cancel', { ...executionRoute('cancelJob'), schema: { ...executionRoute('cancelJob').schema, summary: 'Cancel a job and terminate its process tree', params: jsonSchema(jobIdParamsSchema) } }, async (request) => ({ data: await coordinator.cancel(jobIdParamsSchema.parse(request.params).id, request.id), requestId: request.id }));
  app.post('/v1/jobs/:id/retry', { ...executionRoute('retryJob'), schema: { ...executionRoute('retryJob').schema, summary: 'Retry a failed or cancelled job with a new attempt', params: jsonSchema(jobIdParamsSchema), body: jsonSchema(retryJobSchema) } }, async (request) => ({ data: coordinator.retry(jobIdParamsSchema.parse(request.params).id, retryJobSchema.parse(request.body).idempotencyKey, request.id), requestId: request.id }));
  app.get('/v1/jobs/:id/events', { ...secure, schema: { operationId: 'streamJobEvents', tags: ['D2'], security: [{ localToken: [] }], params: jsonSchema(jobIdParamsSchema), response: { 200: { content: { 'text/event-stream': { schema: { type: 'string' } } } } } } }, async (request, reply) => {
    await streamJobEvents(request, reply, config, jobStore, eventBus, jobIdParamsSchema.parse(request.params).id, { eventStore, registry: sseRegistry });
    return reply;
  });
  app.get('/v1/jobs/:id/artifacts', { ...executionRoute('listArtifacts'), schema: { ...executionRoute('listArtifacts').schema, summary: 'List core-generated artifacts for an attempt', params: jsonSchema(jobIdParamsSchema), querystring: jsonSchema(artifactQuerySchema) } }, async (request) => {
    const id = jobIdParamsSchema.parse(request.params).id;
    const query = artifactQuerySchema.parse(request.query);
    const job = coordinator.view(id);
    const attempt = query.attempt === undefined ? job.attempts.at(-1) : job.attempts.find((candidate) => candidate.number === query.attempt);
    if (attempt === undefined) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', 'Artifact not found.');
    return { data: { jobId: id, attemptNumber: attempt.number, status: attempt.status, artifacts: attempt.artifacts, telemetry: attempt.telemetry, ...coreMetadata }, requestId: request.id };
  });
  app.get('/v1/jobs/:id/artifacts/download', { ...secure, schema: { operationId: 'downloadArtifact', tags: ['D2'], security: [{ localToken: [] }], params: jsonSchema(jobIdParamsSchema), querystring: jsonSchema(artifactDownloadSchema), response: { 200: { content: { 'application/octet-stream': { schema: { type: 'string' } } } } } } }, async (request, reply) => {
    const id = jobIdParamsSchema.parse(request.params).id;
    const query = artifactDownloadSchema.parse(request.query);
    const job = coordinator.view(id);
    const attempt = query.attempt === undefined ? job.attempts.at(-1) : job.attempts.find((candidate) => candidate.number === query.attempt);
    if (attempt === undefined) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', 'Artifact not found.');
    const artifact = readAttemptArtifact(config, id, attempt.number, attempt.directoryName, attempt.artifacts, query.artifactId);
    reply.header('content-type', artifact.metadata.mediaType);
    reply.header('content-disposition', `attachment; filename="${artifact.metadata.fileName}"`);
    reply.header('x-artifact-sha256', artifact.metadata.sha256);
    return reply.send(artifact.content);
  });
  app.post('/v1/repair/preview', { ...executionRoute('previewRepair'), schema: { ...executionRoute('previewRepair').schema, summary: 'Preview a repair produced by the frozen core', body: jsonSchema(repairPreviewSchema) } }, async (request) => {
    const input = repairPreviewSchema.parse(request.body);
    return { data: coordinator.preview(input.jobId, input.oomLog), requestId: request.id };
  });
  app.post('/v1/repair/apply', { ...executionRoute('applyRepair'), schema: { ...executionRoute('applyRepair').schema, summary: 'Atomically apply a core repair as a new attempt', body: jsonSchema(repairApplySchema) } }, async (request) => {
    const input = repairApplySchema.parse(request.body);
    return { data: coordinator.applyRepair(input.jobId, input.oomLog, input.planSha256, input.idempotencyKey, request.id), requestId: request.id };
  });
  try { await coordinator.recover(); }
  catch (error) {
    await app.close();
    throw error;
  }
  return app;
}
