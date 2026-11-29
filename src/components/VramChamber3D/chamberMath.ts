import type { TrainingConfig, VramBreakdown } from '../../core';
import type { CategoryKey } from '../../lib/vram';

export const CAPACITY_HEIGHT = 4.0;
export const LINEAR_CAPACITY_MULTIPLIER = 1.5;
export const COMPRESSED_OVERFLOW_HEIGHT = 3.2;
export const COMPRESSED_LOG_SCALE = 1.15;
export const LAYER_GAP = 0.08;
export const SYSFRAG_BLOCK_COUNT = 24;
export const EXPLODED_GAP = 0.35;

export type ChamberLayerKey = CategoryKey;
export type ChamberShape = 'blocks' | 'grid' | 'plates' | 'spikes';

export type SysfragBlock = {
  position: [number, number, number];
  scale: number;
  rotation: number;
};

export type ChamberLayer = {
  key: ChamberLayerKey;
  gib: number;
  height: number;
  baseY: number;
  compressed: boolean;
  shape: ChamberShape;
  sheetCount: number;
  spikeCount: number;
  flattened: boolean;
};

export type PagedTray = {
  active: boolean;
  fraction: number;
};

export type ChamberLayout = {
  capacityGib: number;
  totalGib: number;
  linearLimitGib: number;
  capacityHeight: number;
  geometryHeight: number;
  overflowRatio: number;
  compressed: boolean;
  compressionLabel: string | null;
  layers: ChamberLayer[];
  sysfragBlocks: SysfragBlock[];
  pagedTray: PagedTray;
  weightsGrid: boolean;
  activationSheetCount: number;
  logitsSpikeCount: number;
  logitsFlattened: boolean;
};

const LAYER_KEYS: ChamberLayerKey[] = ['sysfrag', 'weights', 'gradopt', 'activations', 'logits'];

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function layerGib(breakdown: VramBreakdown, key: ChamberLayerKey): number {
  switch (key) {
    case 'sysfrag':
      return nonNegative(breakdown.systemAndFrag.totalGib);
    case 'weights':
      return nonNegative(breakdown.weights.gib);
    case 'gradopt':
      return nonNegative(breakdown.gradAndOpt.gib);
    case 'activations':
      return nonNegative(breakdown.activations.gib);
    case 'logits':
      return nonNegative(breakdown.logitsPeak.gib);
  }
}

function shapeFor(key: ChamberLayerKey): ChamberShape {
  switch (key) {
    case 'sysfrag':
      return 'blocks';
    case 'weights':
      return 'grid';
    case 'gradopt':
    case 'activations':
      return 'plates';
    case 'logits':
      return 'spikes';
  }
}

function pagedFraction(note: string): number {
  const match = /paged fraction=([\d.eE+-]+)/.exec(note);
  if (!match) {
    return 0;
  }
  return clamp(Number.parseFloat(match[1]) || 0, 0, 1);
}

function sysfragBlocks(expandable: boolean): SysfragBlock[] {
  return Array.from({ length: SYSFRAG_BLOCK_COUNT }, (_, index) => {
    const column = index % 4;
    const row = Math.floor(index / 4) % 3;
    const depth = Math.floor(index / 12);
    const spread = expandable ? 1 : 0.42;
    const jitter = expandable ? 0.22 : 0.04;
    const x = (column - 1.5) * 0.52 * spread + Math.sin(index * 2.17) * jitter;
    const z = (depth - 0.5) * 0.7 * spread + Math.cos(index * 1.31) * jitter;
    const y = row * 0.12 + (expandable ? Math.sin(index * 0.77) * 0.12 : 0);
    return {
      position: [x, y, z],
      scale: expandable ? 0.82 + (index % 3) * 0.08 : 0.94,
      rotation: expandable ? Math.sin(index * 1.73) * 0.45 : 0,
    };
  });
}

export function deriveChamberLayout(
  breakdown: VramBreakdown,
  config: TrainingConfig,
): ChamberLayout {
  const capacityGib = nonNegative(breakdown.summary.gpuCapacityGib);
  const values = LAYER_KEYS.map((key) => layerGib(breakdown, key));
  const totalGib = values.reduce((sum, value) => sum + value, 0);
  const linearLimitGib = capacityGib * LINEAR_CAPACITY_MULTIPLIER;
  const compressed = totalGib > linearLimitGib && totalGib > 0;
  const overflowRatio =
    linearLimitGib > 0 ? Math.max(0, totalGib / linearLimitGib - 1) : totalGib > 0 ? 1 : 0;
  const compressedHeight =
    CAPACITY_HEIGHT * LINEAR_CAPACITY_MULTIPLIER +
    Math.min(COMPRESSED_OVERFLOW_HEIGHT, Math.log1p(overflowRatio) * COMPRESSED_LOG_SCALE);
  const gapTotal = LAYER_GAP * (LAYER_KEYS.length - 1);
  const linearStackHeight = capacityGib > 0 ? (totalGib / capacityGib) * CAPACITY_HEIGHT : 0;
  const contentHeight = Math.max(
    0,
    (compressed ? compressedHeight : linearStackHeight) - gapTotal,
  );
  const fraction = pagedFraction(breakdown.gradAndOpt.formulaNote);
  const activationSheetCount = clamp(
    Math.round(
      4 +
        nonNegative(config.seqLen) / 4096 +
        (config.flashAttention2 ? 0 : 3) +
        Math.log1p(nonNegative(breakdown.activations.gib)),
    ),
    4,
    16,
  );
  const logitsSpikeCount = clamp(
    Math.round(4 + Math.sqrt(nonNegative(breakdown.logitsPeak.gib)) * 2),
    4,
    16,
  );

  let baseY = 0;
  const layers = LAYER_KEYS.map((key, index): ChamberLayer => {
    const gib = values[index];
    const height =
      totalGib > 0 ? (gib / totalGib) * contentHeight : 0;
    const layer: ChamberLayer = {
      key,
      gib,
      height,
      baseY,
      compressed,
      shape: shapeFor(key),
      sheetCount: key === 'activations' ? activationSheetCount : 0,
      spikeCount: key === 'logits' ? logitsSpikeCount : 0,
      flattened: key === 'logits' && breakdown.logitsPeak.isFused,
    };
    baseY += height + LAYER_GAP;
    return layer;
  });

  const lastLayer = layers.at(-1);
  const stackTop = lastLayer ? lastLayer.baseY + lastLayer.height : 0;
  return {
    capacityGib,
    totalGib,
    linearLimitGib,
    capacityHeight: CAPACITY_HEIGHT,
    geometryHeight: Math.max(CAPACITY_HEIGHT, compressed ? compressedHeight : stackTop),
    overflowRatio,
    compressed,
    compressionLabel: compressed ? '溢出区比例压缩' : null,
    layers,
    sysfragBlocks: sysfragBlocks(config.expandableSegments),
    pagedTray: { active: fraction > 0, fraction },
    weightsGrid: config.mode === 'qlora_4bit',
    activationSheetCount,
    logitsSpikeCount,
    logitsFlattened: breakdown.logitsPeak.isFused,
  };
}
