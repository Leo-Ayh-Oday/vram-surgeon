import path from 'node:path';
import { z } from 'zod';

const finite = z.number().finite().nonnegative();
const positiveInt = z.number().int().positive().max(1_000_000);
const identifier = z.string().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/);

export const gpuSchema = z.object({
  id: identifier,
  name: z.string().min(1).max(200),
  vramGb: z.number().finite().positive().max(1024),
  architecture: z.enum(['Ada', 'Blackwell', 'Ampere', 'Hopper']),
  memoryBusWidthBits: positiveInt,
  memoryBandwidthGbPerSec: finite,
  fp16Tflops: finite,
  int8Tflops: finite,
  supportsBf16: z.boolean(),
  supportsFp8: z.boolean(),
}).strict();

export const modelSchema = z.object({
  modelId: z.string().min(1).max(200).regex(/^[A-Za-z0-9._/-]+$/),
  numParams: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  hiddenSize: positiveInt,
  intermediateSize: positiveInt,
  numHiddenLayers: positiveInt,
  numAttentionHeads: positiveInt,
  numKeyValueHeads: positiveInt,
  headDim: positiveInt,
  vocabSize: positiveInt,
  tieWordEmbeddings: z.boolean(),
  maxPositionEmbeddings: positiveInt,
}).strict().superRefine((model, context) => {
  if (model.numAttentionHeads % model.numKeyValueHeads !== 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['numAttentionHeads'], message: 'Must be divisible by numKeyValueHeads' });
  }
});

export const trainingConfigSchema = z.object({
  mode: z.enum(['full', 'lora', 'qlora_4bit', 'qlora_8bit']),
  batchSize: positiveInt,
  seqLen: positiveInt,
  gradAccumSteps: positiveInt,
  loraRank: positiveInt,
  loraAlpha: z.number().finite().positive().max(1_000_000),
  loraTargetModules: z.array(z.enum(['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj'])).min(1).max(7),
  optimizer: z.enum(['adamw_32bit', 'adamw_8bit', 'paged_adamw_8bit', 'sgd']),
  gradCheckpointing: z.boolean(),
  flashAttention2: z.boolean(),
  fusedCrossEntropy: z.boolean(),
  osEnv: z.enum(['linux_headless', 'windows_wddm']),
  expandableSegments: z.boolean(),
  dynamicPadding: z.boolean(),
}).strict();

export const analysisInputSchema = z.object({
  gpu: gpuSchema,
  model: modelSchema,
  config: trainingConfigSchema,
  oomLog: z.string().max(1_000_000).optional(),
}).strict();

export type AnalysisInput = z.infer<typeof analysisInputSchema>;

export const modelParseSchema = z.object({
  mode: z.enum(['local', 'huggingface']),
  content: z.string().max(1_000_000).optional(),
  filePath: z.string().max(4096).optional(),
  modelId: z.string().max(200).optional(),
  repoId: z.string().max(161).optional(),
  allowNetwork: z.boolean().optional(),
}).strict().superRefine((input, context) => {
  if (input.mode === 'local') {
    if ((input.content === undefined) === (input.filePath === undefined)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide exactly one of content or filePath' });
    }
  } else if (input.repoId === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['repoId'], message: 'repoId is required' });
  }
});

export const telemetrySchema = z.object({
  schemaVersion: z.literal('vram-telemetry/1'),
  probeVersion: z.string().min(1).max(100),
  capturedAtUtc: z.string().min(1).max(100),
  gpu: z.object({
    name: z.string().min(1).max(200),
    driverVersion: z.string().min(1).max(100),
    cudaRuntimeVersion: z.string().min(1).max(100),
    totalCapacityGib: z.number().finite().positive(),
    computeCapability: z.string().min(1).max(30),
  }).strict(),
  torch: z.object({
    torchVersion: z.string().min(1).max(100),
    cudaAvailable: z.boolean(),
    allocatorBackend: z.string().min(1).max(100),
    expandableSegmentsEnabled: z.boolean(),
  }).strict(),
  os: z.object({
    platform: z.enum(['linux', 'windows']),
    osEnv: z.enum(['linux_headless', 'windows_wddm']),
    displayAttached: z.boolean(),
    driverModel: z.string().min(1).max(30),
  }).strict(),
  calibration: z.object({
    cudaContextGib: finite,
    emptyProcessBaselineGib: finite,
    fragmentationRatio: finite,
    measuredBandwidthGbPerSec: finite.nullable(),
  }).strict(),
  samples: z.array(z.object({
    stepIndex: z.number().int().nonnegative(),
    phase: z.enum(['weights_load', 'forward', 'logits_spike', 'backward', 'optimizer_step', 'oom', 'healed']),
    allocatedGib: finite,
    reservedGib: finite,
    maxAllocatedGib: finite,
    maxReservedGib: z.number().finite().positive(),
    deviceFreeGib: finite,
  }).strict()).min(1).max(100_000),
}).strict();

export const telemetryImportSchema = z.object({
  content: z.string().max(2 * 1024 * 1024).optional(),
  filePath: z.string().max(4096).optional(),
  expectedGpuId: identifier.optional(),
}).strict().superRefine((input, context) => {
  if ((input.content === undefined) === (input.filePath === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide exactly one of content or filePath' });
  }
});

export const probeSchema = z.object({
  model: modelSchema,
  config: trainingConfigSchema,
  expectedGpuId: identifier,
  cwd: z.string().max(4096).optional(),
  bandwidth: z.boolean().default(false),
}).strict();

export const datasetScanSchema = z.object({
  root: z.string().max(4096).optional(),
  path: z.string().max(4096).optional(),
  recursive: z.boolean().default(true),
  maxFiles: z.number().int().positive().max(100_000).default(10_000),
}).strict();

export const datasetAllocateSchema = z.object({
  files: z.array(z.object({
    path: z.string().min(1).max(4096),
    sizeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }).strict()).min(1).max(100_000),
  ratios: z.tuple([z.number().finite().nonnegative(), z.number().finite().nonnegative(), z.number().finite().nonnegative()]).optional(),
  sampleCount: z.number().int().positive().max(100_000).optional(),
  seed: z.string().max(100).optional(),
  tokenEstimateMethod: z.enum(['bytes_div_4']).optional(),
}).strict().superRefine((input, context) => {
  const hasRatios = input.ratios !== undefined;
  const hasCount = input.sampleCount !== undefined;
  if (hasRatios === hasCount) context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide exactly one of ratios or sampleCount' });
  if (input.ratios !== undefined) {
    const sum = input.ratios.reduce((total, ratio) => total + ratio, 0);
    if (Math.abs(sum - 1) > 1e-9 || input.ratios.some((ratio) => ratio === 0)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['ratios'], message: 'Ratios must be positive and sum to 1' });
    }
  }
  if (input.sampleCount !== undefined && input.sampleCount > input.files.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['sampleCount'], message: 'Cannot allocate more samples than available files' });
  }
});

export const artifactPreviewSchema = analysisInputSchema.omit({ oomLog: true });

export const trainingExecutionSchema = z.object({
  kind: z.enum(['training', 'process-smoke']).default('training'),
  script: z.string().min(1).max(4096).refine((value) => !value.includes('\0') && !value.replaceAll('\\', '/').split('/').includes('..') && !path.posix.isAbsolute(value.replaceAll('\\', '/')) && path.win32.parse(value).root === '' && value.toLowerCase().endsWith('.py'), 'Invalid training script'),
  args: z.array(z.string().max(4096).refine((value) => !value.includes('\0'), 'Invalid training argument')).max(100).default([]),
  timeoutMs: z.number().int().positive().max(86_400_000).optional(),
}).strict();

export const draftJobObjectSchema = z.object({
  gpu: gpuSchema,
  model: modelSchema,
  config: trainingConfigSchema,
  execution: trainingExecutionSchema.optional(),
  dataset: z.object({
    scanRoot: z.string().min(1).max(4096).refine((value) => !value.includes('\0') && !value.replaceAll('\\', '/').split('/').includes('..') && !path.posix.isAbsolute(value.replaceAll('\\', '/')) && path.win32.parse(value).root === '', 'Invalid dataset root'),
    allocation: z.array(z.enum(['train', 'validation', 'test'])).min(1).max(100_000),
    files: z.array(z.object({ path: z.string().max(4096), sizeBytes: z.number().int().nonnegative() }).strict()).min(1).max(100_000),
    tokenEstimate: z.object({
      exact: z.literal(false),
      method: z.literal('bytes_div_4'),
      estimatedTokens: z.number().int().nonnegative(),
    }).strict(),
  }).strict(),
  idempotencyKey: z.string().min(8).max(200),
}).strict();

export const draftJobSchema = draftJobObjectSchema.superRefine((job, context) => {
  if (job.dataset.allocation.length !== job.dataset.files.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['dataset', 'allocation'], message: 'Allocation must contain one split per file' });
  }
  const bytes = job.dataset.files.reduce((total, file) => total + BigInt(file.sizeBytes), 0n);
  if (BigInt(job.dataset.tokenEstimate.estimatedTokens) !== (bytes + 3n) / 4n) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['dataset', 'tokenEstimate'], message: 'Token estimate must equal ceil(total bytes / 4)' });
  }
});

export const jobIdParamsSchema = z.object({ id: z.string().uuid() }).strict();
export const retryJobSchema = z.object({ idempotencyKey: z.string().min(8).max(200) }).strict();
export const repairPreviewSchema = z.object({
  jobId: z.string().uuid(),
  oomLog: z.string().max(1_000_000).optional(),
}).strict();
export const repairApplySchema = repairPreviewSchema.extend({
  planSha256: z.string().regex(/^[0-9a-f]{64}$/),
  idempotencyKey: z.string().min(8).max(200),
}).strict();
export const artifactQuerySchema = z.object({ attempt: z.coerce.number().int().positive().max(1000).optional() }).strict();
export const artifactDownloadSchema = artifactQuerySchema.extend({ artifactId: z.enum(['llama-factory-yaml', 'unsloth-python', 'launch-shell', 'launch-powershell', 'checklist']) }).strict();
