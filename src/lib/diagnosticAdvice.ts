import type { ConfigPatch, SurgicalPlan, SurgicalStep, TrainingConfig, VramBreakdown } from '../core';
import { CATEGORY_LABELS, type CategoryKey } from './vram';

export type DiagnosticAdvice = {
  headline: string;
  actionHint: string;
  targetCategory: CategoryKey;
};

type ActionCopy = {
  label: string;
  hint: string;
  category: CategoryKey;
};

type ConfigChange = {
  key: keyof TrainingConfig;
  value: TrainingConfig[keyof TrainingConfig];
};

const FIELD_COPY: Partial<Record<keyof TrainingConfig, ActionCopy>> = {
  batchSize: {
    label: '降低单次批次',
    hint: '减小 micro-batch，直接降低激活峰值。',
    category: 'activations',
  },
  seqLen: {
    label: '缩减序列长度',
    hint: '这是有损兜底手段，会截断长文上下文。',
    category: 'activations',
  },
  gradAccumSteps: {
    label: '增加梯度累积',
    hint: '同步调整梯度累积以保持等效批量；累积步数本身不增加显存峰值。',
    category: 'activations',
  },
  loraRank: {
    label: '降低 LoRA 秩',
    hint: '缩小适配器规模，代价是部分表达能力。',
    category: 'gradopt',
  },
  gradCheckpointing: {
    label: '梯度检查点',
    hint: '用少量重算换取更低激活峰值，吞吐会有所下降。',
    category: 'activations',
  },
  flashAttention2: {
    label: 'FlashAttention-2',
    hint: '减少注意力中间矩阵，降低激活峰值。',
    category: 'activations',
  },
  fusedCrossEntropy: {
    label: '融合交叉熵',
    hint: '避免整张词表概率矩阵造成瞬时峰值。',
    category: 'logits',
  },
  expandableSegments: {
    label: '可扩展显存段',
    hint: '整理分配器碎片，不减少模型参数。',
    category: 'sysfrag',
  },
};

function copyForChange(change: ConfigChange): ActionCopy {
  if (change.key === 'mode') {
    const label =
      change.value === 'qlora_4bit'
        ? '4-bit 量化'
        : change.value === 'qlora_8bit'
          ? '8-bit 量化'
          : change.value === 'lora'
            ? 'LoRA 16-bit'
            : '全参微调';
    return {
      label,
      hint: '按手术补丁切换微调模式与主干权重精度。',
      category: 'weights',
    };
  }
  if (change.key === 'optimizer') {
    const label =
      change.value === 'paged_adamw_8bit'
        ? '分页优化器'
        : change.value === 'adamw_8bit'
          ? '8-bit 优化器'
          : change.value === 'sgd'
            ? 'SGD 优化器'
            : 'AdamW 32-bit 优化器';
    return {
      label,
      hint:
        change.value === 'paged_adamw_8bit'
          ? '将优化器状态切换为 8-bit 并按需 CPU 分页，降低优化器显存峰值。'
          : '按手术补丁切换优化器，降低优化器状态占用。',
      category: 'gradopt',
    };
  }
  return (
    FIELD_COPY[change.key] ?? {
      label: String(change.key),
      hint: '应用核心手术补丁中的这项配置变更。',
      category: 'gradopt',
    }
  );
}

function patchChanges(patch: ConfigPatch): ConfigChange[] {
  return (Object.keys(patch) as Array<keyof TrainingConfig>).flatMap((key) => {
    const value = patch[key];
    return value === undefined ? [] : [{ key, value }];
  });
}

function appliedChanges(step: SurgicalStep, config: TrainingConfig): ConfigChange[] {
  return patchChanges(step.configPatch).filter(({ key, value }) => {
    if (key === 'loraTargetModules') {
      const next = value as string[];
      return (
        next.length !== config.loraTargetModules.length ||
        next.some((item, index) => item !== config.loraTargetModules[index])
      );
    }
    return value !== config[key];
  });
}

export function describeSurgicalStep(step: SurgicalStep): string {
  return patchChanges(step.configPatch)
    .map((change) => copyForChange(change).label)
    .join(' + ');
}

function largestCategory(breakdown: VramBreakdown): CategoryKey {
  const categories: Array<[CategoryKey, number]> = [
    ['weights', breakdown.weights.gib],
    ['gradopt', breakdown.gradAndOpt.gib],
    ['activations', breakdown.activations.gib],
    ['logits', breakdown.logitsPeak.gib],
    ['sysfrag', breakdown.systemAndFrag.totalGib],
  ];
  return categories.reduce((largest, entry) => (entry[1] > largest[1] ? entry : largest))[0];
}

export function deriveDiagnosticAdvice(
  breakdown: VramBreakdown,
  config: TrainingConfig,
  previewPlan: SurgicalPlan,
): DiagnosticAdvice {
  const first = previewPlan.steps[0];
  if (first) {
    const changes = appliedChanges(first, config);
    if (changes.length > 0) {
      const copies = changes.map(copyForChange);
      return {
        headline: `优先执行：${copies.map((copy) => copy.label).join(' + ')}，预计省 ${first.savedGib.toFixed(2)} GB`,
        actionHint: copies.map((copy) => copy.hint).join(''),
        targetCategory: copies[0].category,
      };
    }
    return {
      headline: '当前计划首步已生效，不重复建议开启同一开关',
      actionHint: '请重新求解手术计划，再执行尚未应用的步骤。',
      targetCategory: largestCategory(breakdown),
    };
  }

  const headroom = breakdown.summary.headRoomGib;
  const targetCategory = largestCategory(breakdown);
  if (!breakdown.summary.isOom) {
    return {
      headline: `当前安全余量 ${headroom.toFixed(2)} GB，无需继续压缩显存`,
      actionHint: `主要瓶颈为${
        breakdown.summary.bottleneckType === 'MEMORY_BOUND' ? '显存' : '算力'
      }；最大分项是${CATEGORY_LABELS[targetCategory]}。`,
      targetCategory,
    };
  }
  return {
    headline: `当前仍超出 ${Math.abs(headroom).toFixed(2)} GB，核心未找到可用手术步骤`,
    actionHint: '请检查输入配置或改用更小模型，不虚构未经验证的修复效果。',
    targetCategory,
  };
}
