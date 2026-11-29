import { describe, expect, it } from 'vitest';
import {
  getGpuById,
  getModelById,
  solveAutoHeal,
  type ConfigPatch,
  type HardwareTelemetryReport,
} from '../../src/core';
import { SCENARIOS } from '../../src/lib/scenarios';
import { DEFAULT_TELEMETRY } from '../../src/lib/sampleTelemetry';
import {
  calculateTotalDeviation,
  createConfigurationFingerprint,
  evaluateTelemetryPairing,
  gpuMatchesTelemetry,
  isMockTelemetry,
  parseTelemetryReport,
  TELEMETRY_IMPORT_MAX_BYTES,
  telemetryPeak,
  validateTelemetryImportSize,
} from '../../src/lib/telemetry';
import {
  createInitialWorkbenchState,
  workbenchReducer,
  type WorkbenchState,
} from '../../src/lib/workbench';

function fixtures() {
  const preset = SCENARIOS['8g'];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error('测试预设缺失');
  }
  return { gpu, model, config: preset.config };
}

function copyReport(): HardwareTelemetryReport {
  return structuredClone(DEFAULT_TELEMETRY);
}

describe('telemetry validation and binding', () => {
  it('validates the complete frozen schema and detects MOCK data', () => {
    const parsed = parseTelemetryReport(JSON.stringify(DEFAULT_TELEMETRY));
    expect(parsed).toEqual(DEFAULT_TELEMETRY);
    expect(isMockTelemetry(parsed)).toBe(true);
    expect(parsed.samples).toHaveLength(4);
    expect(telemetryPeak(parsed)).toBe(5.0605068359375);
  });

  it('rejects missing fields and negative memory values', () => {
    const missing = copyReport();
    const incomplete = { ...missing, gpu: { name: missing.gpu.name } };
    expect(() => parseTelemetryReport(JSON.stringify(incomplete))).toThrow(/gpu.driverVersion/);

    const negative = copyReport();
    negative.samples[0].allocatedGib = -1;
    expect(() => parseTelemetryReport(JSON.stringify(negative))).toThrow(/非负有限数字/);
  });

  it('accepts only finite non-negative calibration bandwidth or null', () => {
    const serialized = JSON.stringify(DEFAULT_TELEMETRY);
    for (const value of ['null', '0', '298.4']) {
      const content = serialized.replace(
        '"measuredBandwidthGbPerSec":298.4',
        `"measuredBandwidthGbPerSec":${value}`,
      );
      expect(parseTelemetryReport(content).calibration.measuredBandwidthGbPerSec).toBe(
        value === 'null' ? null : Number(value),
      );
    }
    for (const value of ['-0.01', '1e999']) {
      const content = serialized.replace(
        '"measuredBandwidthGbPerSec":298.4',
        `"measuredBandwidthGbPerSec":${value}`,
      );
      expect(() => parseTelemetryReport(content)).toThrow(/measuredBandwidthGbPerSec/);
    }
    const nonNumeric = serialized.replace(
      '"measuredBandwidthGbPerSec":298.4',
      '"measuredBandwidthGbPerSec":"fast"',
    );
    expect(() => parseTelemetryReport(nonNumeric)).toThrow(/measuredBandwidthGbPerSec/);
  });

  it('enforces the 2 MiB telemetry import boundary', () => {
    expect(TELEMETRY_IMPORT_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(() => validateTelemetryImportSize(0)).not.toThrow();
    expect(() => validateTelemetryImportSize(TELEMETRY_IMPORT_MAX_BYTES)).not.toThrow();
    expect(() => validateTelemetryImportSize(TELEMETRY_IMPORT_MAX_BYTES + 1)).toThrow(/2 MiB/);
  });

  it('is stable for equal inputs and changes for every TrainingConfig field', () => {
    const { gpu, model, config } = fixtures();
    const baseline = createConfigurationFingerprint(gpu, model, config);
    expect(createConfigurationFingerprint(gpu, model, { ...config })).toBe(baseline);

    const patches: ConfigPatch[] = [
      { mode: 'lora' },
      { batchSize: 2 },
      { seqLen: 4096 },
      { gradAccumSteps: 4 },
      { loraRank: 8 },
      { loraAlpha: 32 },
      { loraTargetModules: ['q_proj'] },
      { optimizer: 'adamw_8bit' },
      { gradCheckpointing: false },
      { flashAttention2: true },
      { fusedCrossEntropy: true },
      { osEnv: 'linux_headless' },
      { expandableSegments: true },
      { dynamicPadding: false },
    ];
    for (const patch of patches) {
      expect(createConfigurationFingerprint(gpu, model, { ...config, ...patch })).not.toBe(baseline);
    }

    expect(
      createConfigurationFingerprint({ ...gpu, name: 'NVIDIA GeForce RTX 4060' }, model, config),
    ).not.toBe(baseline);
    expect(
      createConfigurationFingerprint(gpu, { ...model, hiddenSize: model.hiddenSize + 1 }, config),
    ).not.toBe(baseline);
  });

  it('requires matching normalized GPU name and capacity within the numeric epsilon only', () => {
    const { gpu } = fixtures();
    const report = copyReport();
    report.gpu.name = 'nvidia geforce rtx-5050';
    report.gpu.totalCapacityGib = gpu.vramGb + 0.05;
    expect(gpuMatchesTelemetry(gpu, report)).toBe(false);

    report.gpu.name = 'NVIDIA GeForce RTX 4060';
    expect(gpuMatchesTelemetry(gpu, report)).toBe(false);

    report.gpu.name = gpu.name;
    report.gpu.totalCapacityGib = gpu.vramGb + 5e-10;
    expect(gpuMatchesTelemetry(gpu, report)).toBe(true);
    report.gpu.totalCapacityGib = gpu.vramGb - 5e-10;
    expect(gpuMatchesTelemetry(gpu, report)).toBe(true);
    report.gpu.totalCapacityGib = gpu.vramGb + 2e-9;
    expect(gpuMatchesTelemetry(gpu, report)).toBe(false);
    report.gpu.totalCapacityGib = gpu.vramGb - 2e-9;
    expect(gpuMatchesTelemetry(gpu, report)).toBe(false);
  });

  it('withholds deviation until explicit confirmation, then pairs the current fingerprint', () => {
    const { gpu, model, config } = fixtures();
    const fingerprint = createConfigurationFingerprint(gpu, model, config);
    expect(evaluateTelemetryPairing(DEFAULT_TELEMETRY, gpu, model, config, null, 6)).toEqual({
      status: 'unconfirmed',
    });
    expect(
      evaluateTelemetryPairing(DEFAULT_TELEMETRY, gpu, model, config, { fingerprint, confirmedAtUtc: 'now' }, 6),
    ).toEqual({
      status: 'paired',
      deviation: calculateTotalDeviation(6, DEFAULT_TELEMETRY),
    });
  });

  it('invalidates a binding after any configuration change', () => {
    const { gpu, model, config } = fixtures();
    const binding = {
      fingerprint: createConfigurationFingerprint(gpu, model, config),
      confirmedAtUtc: '2026-11-25T00:00:00.000Z',
    };
    const pairing = evaluateTelemetryPairing(
      DEFAULT_TELEMETRY,
      gpu,
      model,
      { ...config, loraRank: config.loraRank / 2 },
      binding,
      6,
    );
    expect(pairing).toEqual({ status: 'stale' });
  });

  it('refuses GPU name or capacity mismatch even without a binding', () => {
    const { gpu, model, config } = fixtures();
    const wrongName = copyReport();
    wrongName.gpu.name = 'NVIDIA GeForce RTX 4090';
    expect(evaluateTelemetryPairing(wrongName, gpu, model, config, null, 6).status).toBe(
      'gpu-mismatch',
    );

    const wrongCapacity = copyReport();
    wrongCapacity.gpu.totalCapacityGib = 24;
    expect(evaluateTelemetryPairing(wrongCapacity, gpu, model, config, null, 6).status).toBe(
      'gpu-mismatch',
    );

    const tolerated = copyReport();
    tolerated.gpu.totalCapacityGib = gpu.vramGb + 0.05;
    expect(gpuMatchesTelemetry(gpu, tolerated)).toBe(false);
  });

  it('computes only the total peak deviation using max(maxReservedGib)', () => {
    const report = copyReport();
    const deviation = calculateTotalDeviation(6, report);
    expect(deviation.measuredGib).toBe(5.0605068359375);
    expect(deviation.signedGib).toBeCloseTo(0.9394931640625, 12);
    expect(deviation.absoluteGib).toBeCloseTo(0.9394931640625, 12);
    expect(deviation.percent).toBeCloseTo((0.9394931640625 / 5.0605068359375) * 100, 10);
  });

  it('requires fresh confirmation after an A to B to A configuration round-trip', () => {
    const { gpu, model, config } = fixtures();
    const fingerprint = createConfigurationFingerprint(gpu, model, config);
    let state = createInitialWorkbenchState();
    state = workbenchReducer(state, {
      type: 'confirm-telemetry',
      binding: { fingerprint, confirmedAtUtc: '2026-11-25T00:00:00.000Z' },
    });
    expect(state.telemetryBinding?.fingerprint).toBe(fingerprint);

    state = workbenchReducer(state, { type: 'patch', patch: { seqLen: config.seqLen * 2 } });
    expect(state.telemetryBinding).toBeNull();
    state = workbenchReducer(state, { type: 'patch', patch: { seqLen: config.seqLen } });
    expect(state.telemetryBinding).toBeNull();
    expect(
      evaluateTelemetryPairing(state.telemetry, gpu, model, state.config, state.telemetryBinding, 6).status,
    ).toBe('unconfirmed');
  });

  it('clears telemetry confirmation for every hardware, model, heal and restore mutation', () => {
    const { gpu, model, config } = fixtures();
    const binding = { fingerprint: 'confirmed', confirmedAtUtc: '2026-11-25T00:00:00.000Z' };
    const initial = createInitialWorkbenchState();
    const confirmed = workbenchReducer(initial, { type: 'confirm-telemetry', binding });
    const mutations = [
      { type: 'gpu', id: 'rtx-4060ti-16g' },
      { type: 'model', id: 'meta-llama/Llama-3.1-8B-Instruct' },
      { type: 'custom-model', model: { ...model, modelId: 'owner/custom-model' } },
      { type: 'patch', patch: { seqLen: config.seqLen * 2 } },
    ] as const;
    for (const action of mutations) {
      expect(workbenchReducer(confirmed, action).telemetryBinding).toBeNull();
    }

    const source = { ...config, mode: 'full' as const, seqLen: 32768, batchSize: 4 };
    const plan = solveAutoHeal(gpu, model, source);
    expect(plan.steps.length).toBeGreaterThan(0);
    let state: WorkbenchState = { ...initial, config: source };
    state = workbenchReducer(state, { type: 'confirm-telemetry', binding });
    state = workbenchReducer(state, { type: 'heal', plan });
    expect(state.telemetryBinding).toBeNull();
    state = workbenchReducer(state, { type: 'confirm-telemetry', binding });
    state = workbenchReducer(state, { type: 'advance-heal' });
    expect(state.telemetryBinding).toBeNull();
    state = workbenchReducer(state, { type: 'confirm-telemetry', binding });
    state = workbenchReducer(state, { type: 'complete-heal' });
    expect(state.telemetryBinding).toBeNull();
    state = workbenchReducer(state, { type: 'confirm-telemetry', binding });
    state = workbenchReducer(state, { type: 'restore' });
    expect(state.telemetryBinding).toBeNull();
    expect(state.config).toEqual(source);
  });
});
