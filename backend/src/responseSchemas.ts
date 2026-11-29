import { z } from 'zod';
import { CORE_SHA256, CORE_VERSION } from './adapters/core.js';
import { draftJobSnapshotSchema } from './domain/jobs.js';
import { attemptSchema, executionAuditSchema, executionSnapshotSchema } from './orchestration/jobStore.js';
import { artifactMetadataSchema } from './domain/artifacts.js';
import { modelSchema, telemetrySchema, trainingConfigSchema } from './schemas.js';

const metadataSchema = z.object({ coreVersion: z.literal(CORE_VERSION), coreSha256: z.object(Object.fromEntries(Object.keys(CORE_SHA256).map((key) => [key, z.literal(CORE_SHA256[key as keyof typeof CORE_SHA256])]))).strict() });
const finite = z.number().finite();
const positive = z.number().finite().positive();
const vramCategorySchema = z.record(z.enum(['weights', 'gradAndOpt', 'activations', 'logitsPeak', 'systemAndFrag']), finite);
const breakdownSchema = z.object({
  weights: z.object({ bytes: finite, gib: finite, formulaNote: z.string() }).strict(),
  gradAndOpt: z.object({ bytes: finite, gib: finite, trainableParams: positive, formulaNote: z.string() }).strict(),
  activations: z.object({ bytes: finite, gib: finite, attentionMatrixBytes: finite, formulaNote: z.string() }).strict(),
  logitsPeak: z.object({ bytes: finite, gib: finite, isFused: z.boolean(), formulaNote: z.string() }).strict(),
  systemAndFrag: z.object({ cudaContextGib: finite, osReservedGib: finite, fragmentationGib: finite, totalGib: finite, formulaNote: z.string() }).strict(),
  summary: z.object({ totalAllocatedGib: finite, totalReservedPeakGib: finite, gpuCapacityGib: positive, utilizationRatio: finite, isOom: z.boolean(), headRoomGib: finite, bottleneckType: z.enum(['MEMORY_BOUND', 'COMPUTE_BOUND']) }).strict(),
}).strict();
const diagnosisSchema = z.object({
  parsed: z.boolean(), rawLog: z.string(), triedToAllocateGib: finite, totalCapacityGib: finite,
  allocatedGib: finite, reservedGib: finite, unallocatedGapGib: finite,
  rootCause: z.enum(['VOCAB_LOGITS_SPIKE', 'ACTIVATION_EXPLOSION', 'WEIGHT_OVERFLOW', 'ALLOCATOR_FRAGMENTATION', 'UNKNOWN']), evidence: z.string(),
}).strict();
const planSchema = z.object({  steps: z.array(z.object({ stepIndex: z.number().int().positive(), actionName: z.string(), configPatch: trainingConfigSchema.partial(), savedGib: finite, beforeGib: finite, afterGib: finite, sideEffectNote: z.string() }).strict()).max(1000),
  originalConfig: trainingConfigSchema, healedConfig: trainingConfigSchema,
  beforeBreakdown: breakdownSchema, afterBreakdown: breakdownSchema,
  diff: z.object({ perCategoryDeltaGib: vramCategorySchema, totalAllocatedDeltaGib: finite, reservedPeakDeltaGib: finite, oomResolved: z.boolean(), changedConfigKeys: z.array(z.enum(['mode', 'batchSize', 'seqLen', 'gradAccumSteps', 'loraRank', 'loraAlpha', 'loraTargetModules', 'optimizer', 'gradCheckpointing', 'flashAttention2', 'fusedCrossEntropy', 'osEnv', 'expandableSegments', 'dynamicPadding'])) }).strict(),
  totalSavedGib: finite, isHealed: z.boolean(),
  animationTimeline: z.array(z.object({ frameIndex: z.number().int(), timestampMs: finite, phase: z.enum(['weights_load', 'forward', 'logits_spike', 'backward', 'optimizer_step', 'oom', 'healed']), categoryGib: vramCategorySchema, allocatedGib: finite, reservedGib: finite, capacityGib: positive, pressureRatio: finite }).strict()).optional(),
}).strict();
const artifactsSchema = z.object({
  llamaFactoryYaml: z.string(), unslothPythonScript: z.string(), launchShellScript: z.string(), launchPowerShellScript: z.string(),
  checklist: z.array(z.object({ id: z.string(), title: z.string(), detail: z.string(), severity: z.enum(['critical', 'warning', 'info']) }).strict()).max(100),
}).strict();

export const analyzeResponseSchema = z.object({ breakdown: breakdownSchema, diagnosis: diagnosisSchema, previewPlan: planSchema, ...metadataSchema.shape }).strict();
export const artifactsResponseSchema = z.object({ artifacts: artifactsSchema, breakdown: breakdownSchema, ...metadataSchema.shape }).strict();
export const modelParseResponseSchema = z.object({ model: modelSchema, source: z.enum(['inline', 'local-file', 'huggingface']), ...metadataSchema.shape }).strict();
export const telemetryResponseSchema = z.object({ report: telemetrySchema, mock: z.boolean(), calibrationRecorded: z.boolean(), ...metadataSchema.shape }).strict();
export const datasetScanResponseSchema = z.object({
  root: z.string(), files: z.array(z.object({ path: z.string(), sizeBytes: z.number().int().nonnegative(), type: z.enum(['jsonl', 'json', 'csv', 'tsv', 'parquet', 'arrow', 'txt', 'unknown']) }).strict()).max(100_000),
  totalBytes: z.number().int().nonnegative(), truncated: z.boolean(), coreMetadata: metadataSchema,
}).strict();
export const datasetAllocateResponseSchema = z.object({
  splits: z.object({ train: z.array(z.string()).max(100_000), validation: z.array(z.string()).max(100_000), test: z.array(z.string()).max(100_000) }).strict(),
  counts: z.object({ train: z.number().int().nonnegative(), validation: z.number().int().nonnegative(), test: z.number().int().nonnegative() }).strict(),
  tokenEstimate: z.object({ exact: z.literal(false), method: z.literal('bytes_div_4'), estimatedTokens: z.number().int().nonnegative() }).strict(),
}).strict();
export const jobViewSchema = draftJobSnapshotSchema.omit({ status: true, audit: true }).extend({
  status: z.enum(['draft', 'validating', 'queued', 'running', 'succeeded', 'failed', 'cancelled']),
  attempts: z.array(attemptSchema).max(1000),
  orchestration: executionSnapshotSchema.omit({ id: true, draftSha256: true, attempts: true, audit: true, stateHash: true, previousStateHash: true }),
  audit: z.array(z.union([draftJobSnapshotSchema.shape.audit.element, executionAuditSchema])).max(10_001),
}).strict();
export const repairPreviewResponseSchema = z.object({
  plan: planSchema,
  diagnosis: diagnosisSchema,
  planSha256: z.string().regex(/^[0-9a-f]{64}$/),
  ...metadataSchema.shape,
}).strict();
export const artifactListResponseSchema = z.object({
  jobId: z.string().uuid(),
  attemptNumber: z.number().int().positive(),
  status: z.string(),
  artifacts: z.array(artifactMetadataSchema).length(5),
  telemetry: attemptSchema.shape.telemetry,
  ...metadataSchema.shape,
}).strict();
export const draftJobResponseSchema = jobViewSchema;
export const healthResponseSchema = z.object({
  status: z.literal('ok'), serviceVersion: z.string(), mode: z.string(), ...metadataSchema.shape,
  capabilities: z.record(z.string(), z.boolean()),
}).strict();

export const responseDataSchemas = {
  analyze: analyzeResponseSchema,
  parseModel: modelParseResponseSchema,
  importTelemetry: telemetryResponseSchema,
  probeTelemetry: telemetryResponseSchema,
  scanDataset: datasetScanResponseSchema,
  allocateDataset: datasetAllocateResponseSchema,
  previewArtifacts: artifactsResponseSchema,
  createDraftJob: jobViewSchema,
  getDraftJob: jobViewSchema,
  startJob: jobViewSchema,
  cancelJob: jobViewSchema,
  retryJob: jobViewSchema,
  previewRepair: repairPreviewResponseSchema,
  applyRepair: jobViewSchema,
  listArtifacts: artifactListResponseSchema,
} as const;
