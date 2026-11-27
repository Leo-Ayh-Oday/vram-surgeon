import { describe, expect, it } from 'vitest';
import {
  BYTES_PER_GIB,
  computeVramBreakdown,
  getGpuById,
  getModelById,
  solveAutoHeal,
  type TrainingConfig,
  type VramBreakdown,
} from '../../src/core';
import {
  CAPACITY_HEIGHT,
  LAYER_GAP,
  LINEAR_CAPACITY_MULTIPLIER,
  SYSFRAG_BLOCK_COUNT,
  deriveChamberLayout,
} from '../../src/components/VramChamber3D/chamberMath';
import { SCENARIOS, type ScenarioKey } from '../../src/lib/scenarios';

function scenario(key: ScenarioKey) {
  const preset = SCENARIOS[key];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error(`场景缺失：${key}`);
  }
  const breakdown = computeVramBreakdown(gpu, model, preset.config);
  const plan = key === 'frag' ? null : solveAutoHeal(gpu, model, preset.config);
  const healedConfig = plan?.healedConfig ?? preset.config;
  return {
    config: preset.config,
    breakdown,
    plan,
    healedConfig,
    healedBreakdown: computeVramBreakdown(gpu, model, healedConfig),
  };
}

function syntheticBreakdown(
  base: VramBreakdown,
  totalGib: number,
  capacityGib = base.summary.gpuCapacityGib,
): VramBreakdown {
  const next = structuredClone(base);
  next.weights = { bytes: totalGib * BYTES_PER_GIB, gib: totalGib, formulaNote: 'synthetic weights' };
  next.gradAndOpt = { bytes: 0, gib: 0, trainableParams: 0, formulaNote: '' };
  next.activations = { bytes: 0, gib: 0, attentionMatrixBytes: 0, formulaNote: '' };
  next.logitsPeak = { bytes: 0, gib: 0, isFused: false, formulaNote: '' };
  next.systemAndFrag = {
    cudaContextGib: 0,
    osReservedGib: 0,
    fragmentationGib: 0,
    totalGib: 0,
    formulaNote: '',
  };
  next.summary = {
    ...next.summary,
    totalAllocatedGib: totalGib,
    totalReservedPeakGib: totalGib,
    gpuCapacityGib: capacityGib,
    utilizationRatio: capacityGib > 0 ? totalGib / capacityGib : 0,
    isOom: totalGib > capacityGib,
    headRoomGib: capacityGib - totalGib,
  };
  return next;
}

describe('deriveChamberLayout', () => {
  it('maps 8g, 8g-healed, 32k, 32k-healed and frag from core values', () => {
    for (const key of ['8g', '32k', 'frag'] as const) {
      const data = scenario(key);
      for (const [config, breakdown] of [
        [data.config, data.breakdown],
        [data.healedConfig, data.healedBreakdown],
      ] as const) {
        const layout = deriveChamberLayout(breakdown, config);
        expect(layout.layers.map((layer) => layer.key)).toEqual([
          'sysfrag',
          'weights',
          'gradopt',
          'activations',
          'logits',
        ]);
        expect(layout.totalGib).toBeCloseTo(breakdown.summary.totalReservedPeakGib, 10);
        expect(layout.layers.find((layer) => layer.key === 'weights')?.gib).toBe(
          breakdown.weights.gib,
        );
        expect(layout.layers.find((layer) => layer.key === 'sysfrag')?.gib).toBe(
          breakdown.systemAndFrag.totalGib,
        );
        expect(layout.compressed).toBe(
          layout.totalGib > layout.linearLimitGib && layout.totalGib > 0,
        );
      }
    }
  });

  it('keeps every linear layer proportional after reserving inter-layer gaps', () => {
    const { config, breakdown } = scenario('8g');
    const layout = deriveChamberLayout(breakdown, config);
    const contentHeight = Math.max(
      0,
      (layout.totalGib / layout.capacityGib) * CAPACITY_HEIGHT - LAYER_GAP * 4,
    );
    expect(layout.compressed).toBe(false);
    for (const layer of layout.layers) {
      expect(layer.height).toBeCloseTo((layer.gib / layout.totalGib) * contentHeight, 10);
      expect(layer.compressed).toBe(false);
    }
  });

  it('marks compressed 32K geometry while retaining real DOM values', () => {
    const { config, breakdown } = scenario('32k');
    const layout = deriveChamberLayout(breakdown, config);
    expect(layout.compressed).toBe(true);
    expect(layout.compressionLabel).toBe('溢出区比例压缩');
    expect(layout.layers.every((layer) => layer.compressed)).toBe(true);
    expect(layout.layers.find((layer) => layer.key === 'activations')?.gib).toBe(
      breakdown.activations.gib,
    );
    expect(layout.layers.find((layer) => layer.key === 'logits')?.gib).toBe(
      breakdown.logitsPeak.gib,
    );
  });

  it('keeps geometry and the last layer top continuous at the 1.5x boundary', () => {
    const { config, breakdown } = scenario('8g');
    const capacity = breakdown.summary.gpuCapacityGib;
    const boundaryGib = capacity * LINEAR_CAPACITY_MULTIPLIER;
    const epsilon = 0.000001;
    const sample = (totalGib: number) => {
      const layout = deriveChamberLayout(syntheticBreakdown(breakdown, totalGib), config);
      const last = layout.layers.at(-1)!;
      return {
        ...layout,
        stackTop: last.baseY + last.height,
      };
    };
    const before = sample(boundaryGib - epsilon);
    const boundary = sample(boundaryGib);
    const after = sample(boundaryGib + epsilon);
    expect(before.compressed).toBe(false);
    expect(boundary.compressed).toBe(false);
    expect(after.compressed).toBe(true);
    expect(boundary.stackTop).toBeCloseTo(6, 10);
    expect(boundary.geometryHeight).toBeCloseTo(boundary.stackTop, 10);
    expect(Math.abs(boundary.geometryHeight - before.geometryHeight)).toBeLessThan(epsilon * 2);
    expect(Math.abs(after.geometryHeight - boundary.geometryHeight)).toBeLessThan(epsilon * 2);
    expect(Math.abs(after.stackTop - boundary.stackTop)).toBeLessThan(epsilon * 2);
  });

  it('handles zero values and extreme overflow with finite bounded geometry', () => {
    const { config, breakdown } = scenario('8g');
    const zero = deriveChamberLayout(syntheticBreakdown(breakdown, 0), config);
    expect(zero.totalGib).toBe(0);
    expect(zero.compressed).toBe(false);
    expect(zero.geometryHeight).toBe(CAPACITY_HEIGHT);
    expect(zero.layers.every((layer) => layer.height === 0 && Number.isFinite(layer.baseY))).toBe(true);

    const extreme = deriveChamberLayout(syntheticBreakdown(breakdown, 8_000_000), config);
    expect(extreme.compressed).toBe(true);
    expect(extreme.geometryHeight).toBeCloseTo(9.2, 10);
    expect(extreme.layers.every((layer) => Number.isFinite(layer.height))).toBe(true);
  });

  it('creates exactly 24 sysfrag blocks and spreads them only when enabled', () => {
    const { config, breakdown } = scenario('8g');
    const clustered = deriveChamberLayout(breakdown, { ...config, expandableSegments: false });
    const scattered = deriveChamberLayout(breakdown, { ...config, expandableSegments: true });
    expect(clustered.sysfragBlocks).toHaveLength(SYSFRAG_BLOCK_COUNT);
    expect(scattered.sysfragBlocks).toHaveLength(SYSFRAG_BLOCK_COUNT);
    expect(scattered.sysfragBlocks).not.toEqual(clustered.sysfragBlocks);
  });

  it('adds a QLoRA grid without changing the core weights height', () => {
    const { config, breakdown } = scenario('8g');
    const quantized = deriveChamberLayout(breakdown, { ...config, mode: 'qlora_4bit' });
    const full = deriveChamberLayout(breakdown, { ...config, mode: 'full' });
    expect(quantized.weightsGrid).toBe(true);
    expect(full.weightsGrid).toBe(false);
    expect(quantized.layers.find((layer) => layer.key === 'weights')?.height).toBe(
      full.layers.find((layer) => layer.key === 'weights')?.height,
    );
  });

  it('activates the paged CPU tray only from an actual formulaNote fraction', () => {
    const { config, breakdown } = scenario('8g');
    const paged = structuredClone(breakdown);
    paged.gradAndOpt.formulaNote = 'T=123; paged fraction=0.25 = min(0.3, offload)';
    paged.summary.isOom = true;
    const layout = deriveChamberLayout(paged, { ...config, optimizer: 'sgd' });
    expect(layout.pagedTray).toEqual({ active: true, fraction: 0.25 });

    const noFraction = structuredClone(breakdown);
    noFraction.gradAndOpt.formulaNote = 'T=123; no paging';
    noFraction.summary.isOom = true;
    expect(
      deriveChamberLayout(noFraction, { ...config, optimizer: 'paged_adamw_8bit' }).pagedTray,
    ).toEqual({ active: false, fraction: 0 });
  });

  it('varies activation plates with seqLen and FA2, and flattens fused logits', () => {
    const { config, breakdown } = scenario('8g');
    const short = deriveChamberLayout(breakdown, { ...config, seqLen: 2048, flashAttention2: false });
    const long = deriveChamberLayout(breakdown, { ...config, seqLen: 32768, flashAttention2: false });
    const flash = deriveChamberLayout(breakdown, { ...config, seqLen: 2048, flashAttention2: true });
    expect(long.activationSheetCount).toBeGreaterThan(short.activationSheetCount);
    expect(flash.activationSheetCount).toBeLessThan(short.activationSheetCount);

    const fused = structuredClone(breakdown);
    fused.logitsPeak.isFused = true;
    const layout = deriveChamberLayout(fused, config as TrainingConfig);
    expect(layout.logitsFlattened).toBe(true);
    expect(layout.layers.find((layer) => layer.key === 'logits')?.flattened).toBe(true);
  });
});
