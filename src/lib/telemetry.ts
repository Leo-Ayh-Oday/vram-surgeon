import type {
  GpuSpec,
  HardwareTelemetryReport,
  ModelArchitectureSpec,
  OsEnv,
  TrainingConfig,
  VramPhase,
} from '../core';

export const TELEMETRY_IMPORT_MAX_BYTES = 2 * 1024 * 1024;

export function validateTelemetryImportSize(bytes: number): void {
  if (bytes > TELEMETRY_IMPORT_MAX_BYTES) {
    throw new Error('遥测文件超过 2 MiB，拒绝读取。');
  }
}

export type TelemetryBinding = {
  fingerprint: string;
  confirmedAtUtc: string;
};

export type TotalDeviation = {
  theoreticalGib: number;
  measuredGib: number;
  signedGib: number;
  absoluteGib: number;
  percent: number;
};

export type TelemetryPairing =
  | { status: 'missing' }
  | { status: 'unconfirmed' }
  | { status: 'stale' }
  | { status: 'gpu-mismatch'; reason: string }
  | { status: 'paired'; deviation: TotalDeviation };

const PHASES: readonly VramPhase[] = [
  'weights_load',
  'forward',
  'logits_spike',
  'backward',
  'optimizer_step',
  'oom',
  'healed',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${field} 必须是对象。`);
  }
  return value;
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} 必须是非空字符串。`);
  }
  return value;
}

function boolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new Error(`${field} 必须是布尔值。`);
  }
  return value;
}

function number(value: unknown, field: string, positive = false): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    (positive && value === 0)
  ) {
    throw new Error(`${field} 必须是${positive ? '正' : '非负'}有限数字。`);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new Error(`${field} 含不支持的值：${String(value)}`);
  }
  return value as T;
}

function osEnv(value: unknown): OsEnv {
  return oneOf(value, ['linux_headless', 'windows_wddm'] as const, 'os.osEnv');
}

export function parseTelemetryReport(content: string): HardwareTelemetryReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new Error(`遥测 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const raw = record(parsed, '遥测顶层');
  if (raw.schemaVersion !== 'vram-telemetry/1') {
    throw new Error('schemaVersion 不匹配，需要 vram-telemetry/1。');
  }
  const gpu = record(raw.gpu, 'gpu');
  const torch = record(raw.torch, 'torch');
  const os = record(raw.os, 'os');
  const calibration = record(raw.calibration, 'calibration');
  if (!Array.isArray(raw.samples) || raw.samples.length === 0) {
    throw new Error('文件里没有 samples 采样数据。');
  }

  const capturedAtUtc = text(raw.capturedAtUtc, 'capturedAtUtc');
  if (!Number.isFinite(Date.parse(capturedAtUtc))) {
    throw new Error('capturedAtUtc 不是有效 ISO 时间。');
  }

  const samples = raw.samples.map((value, index) => {
    const sample = record(value, `samples[${index}]`);
    if (typeof sample.stepIndex !== 'number' || !Number.isInteger(sample.stepIndex) || sample.stepIndex < 0) {
      throw new Error(`samples[${index}].stepIndex 必须是非负整数。`);
    }
    return {
      stepIndex: sample.stepIndex,
      phase: oneOf(sample.phase, PHASES, `samples[${index}].phase`),
      allocatedGib: number(sample.allocatedGib, `samples[${index}].allocatedGib`),
      reservedGib: number(sample.reservedGib, `samples[${index}].reservedGib`),
      maxAllocatedGib: number(sample.maxAllocatedGib, `samples[${index}].maxAllocatedGib`),
      maxReservedGib: number(sample.maxReservedGib, `samples[${index}].maxReservedGib`, true),
      deviceFreeGib: number(sample.deviceFreeGib, `samples[${index}].deviceFreeGib`),
    };
  });

  const bandwidth =
    calibration.measuredBandwidthGbPerSec === null
      ? null
      : number(calibration.measuredBandwidthGbPerSec, 'calibration.measuredBandwidthGbPerSec');

  return {
    schemaVersion: 'vram-telemetry/1',
    probeVersion: text(raw.probeVersion, 'probeVersion'),
    capturedAtUtc,
    gpu: {
      name: text(gpu.name, 'gpu.name'),
      driverVersion: text(gpu.driverVersion, 'gpu.driverVersion'),
      cudaRuntimeVersion: text(gpu.cudaRuntimeVersion, 'gpu.cudaRuntimeVersion'),
      totalCapacityGib: number(gpu.totalCapacityGib, 'gpu.totalCapacityGib', true),
      computeCapability: text(gpu.computeCapability, 'gpu.computeCapability'),
    },
    torch: {
      torchVersion: text(torch.torchVersion, 'torch.torchVersion'),
      cudaAvailable: boolean(torch.cudaAvailable, 'torch.cudaAvailable'),
      allocatorBackend: oneOf(
        torch.allocatorBackend,
        ['native', 'cudaMallocAsync'] as const,
        'torch.allocatorBackend',
      ),
      expandableSegmentsEnabled: boolean(
        torch.expandableSegmentsEnabled,
        'torch.expandableSegmentsEnabled',
      ),
    },
    os: {
      platform: oneOf(os.platform, ['linux', 'windows'] as const, 'os.platform'),
      osEnv: osEnv(os.osEnv),
      displayAttached: boolean(os.displayAttached, 'os.displayAttached'),
      driverModel: oneOf(os.driverModel, ['wddm', 'tcc', 'unknown'] as const, 'os.driverModel'),
    },
    calibration: {
      cudaContextGib: number(calibration.cudaContextGib, 'calibration.cudaContextGib'),
      emptyProcessBaselineGib: number(
        calibration.emptyProcessBaselineGib,
        'calibration.emptyProcessBaselineGib',
      ),
      fragmentationRatio: number(calibration.fragmentationRatio, 'calibration.fragmentationRatio'),
      measuredBandwidthGbPerSec: bandwidth,
    },
    samples,
  };
}

export function createConfigurationFingerprint(
  gpu: GpuSpec,
  model: ModelArchitectureSpec,
  config: TrainingConfig,
): string {
  return JSON.stringify({
    version: 1,
    gpu: {
      id: gpu.id,
      name: gpu.name,
      capacityGib: gpu.vramGb,
      architecture: gpu.architecture,
    },
    model: {
      modelId: model.modelId,
      numParams: model.numParams,
      hiddenSize: model.hiddenSize,
      intermediateSize: model.intermediateSize,
      numHiddenLayers: model.numHiddenLayers,
      numAttentionHeads: model.numAttentionHeads,
      numKeyValueHeads: model.numKeyValueHeads,
      headDim: model.headDim,
      vocabSize: model.vocabSize,
      tieWordEmbeddings: model.tieWordEmbeddings,
      maxPositionEmbeddings: model.maxPositionEmbeddings,
    },
    config: {
      mode: config.mode,
      batchSize: config.batchSize,
      seqLen: config.seqLen,
      gradAccumSteps: config.gradAccumSteps,
      loraRank: config.loraRank,
      loraAlpha: config.loraAlpha,
      loraTargetModules: [...config.loraTargetModules],
      optimizer: config.optimizer,
      gradCheckpointing: config.gradCheckpointing,
      flashAttention2: config.flashAttention2,
      fusedCrossEntropy: config.fusedCrossEntropy,
      osEnv: config.osEnv,
      expandableSegments: config.expandableSegments,
      dynamicPadding: config.dynamicPadding,
    },
  });
}

function normalizedGpuName(name: string): string {
  return name
    .toLowerCase()
    .replace(/^nvidia\s+/, '')
    .replace(/^geforce\s+/, '')
    .replace(/[^a-z0-9]+/g, '');
}

export function gpuMatchesTelemetry(gpu: GpuSpec, report: HardwareTelemetryReport): boolean {
  return (
    normalizedGpuName(gpu.name) === normalizedGpuName(report.gpu.name) &&
    Math.abs(gpu.vramGb - report.gpu.totalCapacityGib) <= 1e-9
  );
}

export function calculateTotalDeviation(
  theoreticalGib: number,
  report: HardwareTelemetryReport,
): TotalDeviation {
  const measuredGib = Math.max(...report.samples.map((sample) => sample.maxReservedGib));
  if (!Number.isFinite(theoreticalGib) || !Number.isFinite(measuredGib) || measuredGib <= 0) {
    throw new Error('总偏差计算需要有效的理论峰值与实测 maxReservedGib。');
  }
  const signedGib = theoreticalGib - measuredGib;
  return {
    theoreticalGib,
    measuredGib,
    signedGib,
    absoluteGib: Math.abs(signedGib),
    percent: (signedGib / measuredGib) * 100,
  };
}

export function evaluateTelemetryPairing(
  report: HardwareTelemetryReport | null,
  gpu: GpuSpec,
  model: ModelArchitectureSpec,
  config: TrainingConfig,
  binding: TelemetryBinding | null,
  theoreticalGib: number,
): TelemetryPairing {
  if (!report) {
    return { status: 'missing' };
  }
  const currentFingerprint = createConfigurationFingerprint(gpu, model, config);
  if (binding && binding.fingerprint !== currentFingerprint) {
    return { status: 'stale' };
  }
  if (!gpuMatchesTelemetry(gpu, report)) {
    return {
      status: 'gpu-mismatch',
      reason: `遥测 GPU 为 ${report.gpu.name} / ${report.gpu.totalCapacityGib} GB，当前为 ${gpu.name} / ${gpu.vramGb} GB；名称或容量不一致，禁止配对。`,
    };
  }
  if (!binding) {
    return { status: 'unconfirmed' };
  }
  return {
    status: 'paired',
    deviation: calculateTotalDeviation(theoreticalGib, report),
  };
}

export function telemetryPeak(report: HardwareTelemetryReport): number {
  return Math.max(...report.samples.map((sample) => sample.maxReservedGib));
}

export function telemetryGpuName(report: HardwareTelemetryReport): string {
  return report.gpu.name.replace('NVIDIA GeForce ', '');
}

export function isMockTelemetry(report: HardwareTelemetryReport): boolean {
  return /mock/i.test(report.probeVersion);
}
