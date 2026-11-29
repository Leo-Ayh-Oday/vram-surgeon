import {
  DEFAULT_GPU_ID,
  MODEL_PRESETS,
  computeVramBreakdown,
  diagnoseOom,
  estimateParamCount,
  generateArtifacts,
  getGpuById,
  getModelById,
  normalizeHfConfig,
  parseLocalConfig,
  solveAutoHeal,
} from '../../../src/core/index.js';
export type { GpuSpec, HardwareTelemetryReport, ModelArchitectureSpec, TrainingConfig } from '../../../src/core/index.js';
import type {
  GpuSpec,
  HardwareTelemetryReport,
  ModelArchitectureSpec,
  TrainingConfig,
} from '../../../src/core/index.js';

export const CORE_VERSION = '1.1.3';
export const CORE_SHA256 = {
  types: 'e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7',
  constants: 'e7c42a3d1f0c70e5183086842c06e6e33bd5d3fceefb101280db97ec6ce5c6f4',
  index: '720c0d9d681a52515f11c9b0b8a45721aedbf588745eefa1929879e569ac179c',
  gpuPresets: '1887380fe037a69416fef5df569f58f4f16de775c1c8196654b065d4d4103ee8',
  modelPresets: '340ecff733e8a91f96d14cf995406dc4cdafc8c076cb192dc14cffce340ca913',
  hfParser: '9f06c98ed576faf241d05fa35f354777c62882d9356ee76459c111ad9f8226cb',
  physicsEngine: 'a764fcf08a918df0cb3e771818c306380d34c3406c725e8c152589a28fcab5be',
  oomDiagnostician: 'f22c40e7d332f9cb19605565d70d7d41bdacfb530b6a1a8dd4149e0b13a7bf5c',
  codegen: 'eb84146773e7d5a4f6908ce7724685ad13da4f5e805f367fee884fc605612273',
  telemetryProbe: '996895d1454bd90d01388a6f641c35451d56d1b0f16ca1b28d6cdad0e10607cd',
  telemetrySample: 'e6b31df07bc4c5c73bd8b97bd501bdeae1fc5cebb56d1b56ffcf9124a2f7fea3',
  architectureContract: '0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7',
  tsconfig: '125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2',
} as const;

export const coreMetadata = {
  coreVersion: CORE_VERSION,
  coreSha256: CORE_SHA256,
} as const;

export function requireValidModel(model: ModelArchitectureSpec): ModelArchitectureSpec {
  if (model.numParams !== estimateParamCount(model)) throw new Error('UNKNOWN_MODEL');
  return structuredClone(model);
}

export function requireKnownGpu(gpu: GpuSpec): GpuSpec {
  const known = getGpuById(gpu.id);
  if (known === undefined || JSON.stringify(known) !== JSON.stringify(gpu)) throw new Error('UNKNOWN_GPU');
  return { ...known };
}

export function resolveGpu(id: string): GpuSpec {
  const gpu = getGpuById(id);
  if (gpu === undefined) throw new Error('UNKNOWN_GPU');
  return { ...gpu };
}

export function defaultGpu(): GpuSpec {
  return resolveGpu(DEFAULT_GPU_ID);
}

export function resolveModel(id: string): ModelArchitectureSpec {
  const model = getModelById(id) ?? MODEL_PRESETS.find((candidate) => candidate.modelId === id);
  if (model === undefined) throw new Error('UNKNOWN_MODEL');
  return structuredClone(model);
}

export function normalizeModelConfig(raw: Record<string, unknown>, modelId: string): ModelArchitectureSpec {
  return normalizeHfConfig(raw, modelId);
}

export function parseModelConfig(content: string, modelId?: string): ModelArchitectureSpec {
  return parseLocalConfig(content, modelId);
}

export function validateTelemetry(report: HardwareTelemetryReport, gpu?: GpuSpec, mock = false): void {
  if (report.schemaVersion !== 'vram-telemetry/1') throw new Error('TELEMETRY_SCHEMA_INVALID');
  const values = [
    report.gpu.totalCapacityGib,
    report.calibration.cudaContextGib,
    report.calibration.emptyProcessBaselineGib,
    report.calibration.fragmentationRatio,
    ...(report.calibration.measuredBandwidthGbPerSec === null
      ? []
      : [report.calibration.measuredBandwidthGbPerSec]),
    ...report.samples.flatMap((sample) => [
      sample.allocatedGib,
      sample.reservedGib,
      sample.maxAllocatedGib,
      sample.maxReservedGib,
      sample.deviceFreeGib,
    ]),
  ];
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error('TELEMETRY_VALUE_INVALID');
  }
  if (report.calibration.fragmentationRatio > 1) throw new Error('TELEMETRY_VALUE_INVALID');
  if (!mock && !report.torch.cudaAvailable) throw new Error('TELEMETRY_VALUE_INVALID');
  const capacity = report.gpu.totalCapacityGib;
  const withinCapacity = (value: number): boolean => value <= capacity + 1e-9;
  if (!mock && (!withinCapacity(report.calibration.cudaContextGib) || !withinCapacity(report.calibration.emptyProcessBaselineGib))) {
    throw new Error('TELEMETRY_VALUE_INVALID');
  }
  if (report.samples.length === 0 || report.samples.length > 100_000) {
    throw new Error('TELEMETRY_SCHEMA_INVALID');
  }
  if (!Number.isFinite(Date.parse(report.capturedAtUtc)) || !/^\d{4}-\d{2}-\d{2}T/.test(report.capturedAtUtc)) throw new Error('TELEMETRY_SCHEMA_INVALID');
  let previousStep = -1;
  for (const sample of report.samples) {
    if (sample.stepIndex <= previousStep) throw new Error('TELEMETRY_VALUE_INVALID');
    previousStep = sample.stepIndex;
    if (!mock && (!withinCapacity(sample.reservedGib) || !withinCapacity(sample.maxReservedGib) || !withinCapacity(sample.maxAllocatedGib) || !withinCapacity(sample.deviceFreeGib) || !withinCapacity(sample.deviceFreeGib + sample.reservedGib) || sample.maxAllocatedGib > sample.maxReservedGib + 1e-9)) throw new Error('TELEMETRY_VALUE_INVALID');
  }
  const windows = report.os.platform === 'windows';
  if (windows && report.os.driverModel === 'tcc') throw new Error('TELEMETRY_OS_INVALID');
  if (report.os.osEnv === 'windows_wddm' && (!windows || report.os.driverModel !== 'wddm')) throw new Error('TELEMETRY_OS_INVALID');
  if (report.os.osEnv === 'linux_headless' && windows) throw new Error('TELEMETRY_OS_INVALID');
  if (!windows && report.os.driverModel === 'wddm') throw new Error('TELEMETRY_OS_INVALID');
  if (gpu !== undefined && (Math.abs(report.gpu.totalCapacityGib - gpu.vramGb) > 1e-9 || normalizeGpuName(report.gpu.name) !== normalizeGpuName(gpu.name))) {
    throw new Error('TELEMETRY_GPU_MISMATCH');
  }
}

function normalizeGpuName(name: string): string {
  return name.toLowerCase().replace(/^nvidia\s+/, '').replace(/^geforce\s+/, '').replace(/[^a-z0-9]+/g, '');
}

export function analyzeCore(
  gpu: GpuSpec,
  model: ModelArchitectureSpec,
  config: TrainingConfig,
  oomLog?: string,
) {
  const breakdown = computeVramBreakdown(requireKnownGpu(gpu), requireValidModel(model), config);
  const diagnosis = diagnoseOom(oomLog ?? '', { breakdown });
  const previewPlan = solveAutoHeal(gpu, model, config, diagnosis);
  return { breakdown, diagnosis, previewPlan, ...coreMetadata };
}

export function repairCore(
  gpu: GpuSpec,
  model: ModelArchitectureSpec,
  config: TrainingConfig,
  oomLog?: string,
) {
  const knownGpu = requireKnownGpu(gpu);
  const knownModel = requireValidModel(model);
  const breakdown = computeVramBreakdown(knownGpu, knownModel, config);
  const diagnosis = diagnoseOom(oomLog ?? '', { breakdown });
  const plan = solveAutoHeal(knownGpu, knownModel, config, diagnosis);
  return { plan, diagnosis, breakdown, ...coreMetadata };
}

export function artifactsCore(
  gpu: GpuSpec,
  model: ModelArchitectureSpec,
  config: TrainingConfig,
) {
  const breakdown = computeVramBreakdown(requireKnownGpu(gpu), requireValidModel(model), config);
  return { artifacts: generateArtifacts(model, gpu, config, breakdown), breakdown, ...coreMetadata };
}
