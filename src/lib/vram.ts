import type { VramBreakdown } from '../core';

export type CategoryKey = 'weights' | 'gradopt' | 'activations' | 'logits' | 'sysfrag';

export type SegmentDatum = {
  key: CategoryKey;
  value: number;
};

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  weights: '模型权重',
  gradopt: '梯度与优化器',
  activations: '激活值',
  logits: '输出层词表峰值',
  sysfrag: '系统与碎片',
};

export function formatGib(value: number): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  if (Math.abs(value) >= 100) {
    return value.toFixed(0);
  }
  return value.toFixed(2);
}

export function modelDisplayName(modelId: string): string {
  return modelId.split('/').pop() ?? modelId;
}

export function breakdownToSegments(breakdown: VramBreakdown): SegmentDatum[] {
  return [
    { key: 'weights', value: breakdown.weights.gib },
    { key: 'gradopt', value: breakdown.gradAndOpt.gib },
    { key: 'activations', value: breakdown.activations.gib },
    { key: 'logits', value: breakdown.logitsPeak.gib },
    { key: 'sysfrag', value: breakdown.systemAndFrag.totalGib },
  ];
}

export function formulaFor(
  breakdown: VramBreakdown,
  key: CategoryKey,
): { label: string; gib: number; note: string } {
  switch (key) {
    case 'weights':
      return {
        label: CATEGORY_LABELS.weights,
        gib: breakdown.weights.gib,
        note: breakdown.weights.formulaNote,
      };
    case 'gradopt':
      return {
        label: CATEGORY_LABELS.gradopt,
        gib: breakdown.gradAndOpt.gib,
        note: breakdown.gradAndOpt.formulaNote,
      };
    case 'activations':
      return {
        label: CATEGORY_LABELS.activations,
        gib: breakdown.activations.gib,
        note: breakdown.activations.formulaNote,
      };
    case 'logits':
      return {
        label: CATEGORY_LABELS.logits,
        gib: breakdown.logitsPeak.gib,
        note: breakdown.logitsPeak.formulaNote,
      };
    case 'sysfrag':
      return {
        label: CATEGORY_LABELS.sysfrag,
        gib: breakdown.systemAndFrag.totalGib,
        note: breakdown.systemAndFrag.formulaNote,
      };
  }
}