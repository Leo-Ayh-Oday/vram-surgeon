import { describe, expect, it } from 'vitest';
import {
  computeVramBreakdown,
  getGpuById,
  getModelById,
  solveAutoHeal,
  type TrainingConfig,
} from '../../src/core';
import { deriveDiagnosticAdvice } from '../../src/lib/diagnosticAdvice';
import { SCENARIOS, type ScenarioKey } from '../../src/lib/scenarios';

function context(key: ScenarioKey, overrides: Partial<TrainingConfig> = {}, modelId?: string) {
  const preset = SCENARIOS[key];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(modelId ?? preset.modelId);
  if (!gpu || !model) {
    throw new Error('测试预设缺失');
  }
  const config = { ...preset.config, ...overrides };
  return {
    config,
    breakdown: computeVramBreakdown(gpu, model, config),
    plan: solveAutoHeal(gpu, model, config),
  };
}

describe('deriveDiagnosticAdvice', () => {
  it('prioritizes the first real step on 8G without suggesting already-enabled 4-bit', () => {
    const { config, breakdown, plan } = context('8g');
    const advice = deriveDiagnosticAdvice(breakdown, config, plan);
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(advice.headline).toContain(plan.steps[0].savedGib.toFixed(2));
    expect(advice.targetCategory).toBe(plan.steps[0].actionName.includes('fused') ? 'logits' : 'activations');
    expect(`${advice.headline}${advice.actionHint}`).not.toContain('4-bit');
  });

  it('recommends FlashAttention-2 for 32K when it is not enabled', () => {
    const { config, breakdown, plan } = context('32k');
    const advice = deriveDiagnosticAdvice(breakdown, config, plan);
    expect(plan.steps[0].actionName).toContain('flash-attention');
    expect(advice.headline).toContain('FlashAttention-2');
    expect(advice.targetCategory).toBe('activations');
  });

  it('never suggests FlashAttention-2 after the user enabled it', () => {
    const { config, breakdown, plan } = context('32k', { flashAttention2: true });
    const advice = deriveDiagnosticAdvice(breakdown, config, plan);
    expect(plan.steps.some((step) => step.actionName.includes('flash-attention'))).toBe(false);
    expect(`${advice.headline}${advice.actionHint}`).not.toContain('FlashAttention-2');
  });

  it('never suggests fused cross entropy after the user enabled it', () => {
    const { config, breakdown, plan } = context('8g', { fusedCrossEntropy: true });
    const advice = deriveDiagnosticAdvice(breakdown, config, plan);
    expect(plan.steps.some((step) => step.actionName.includes('fused-cross-entropy'))).toBe(false);
    expect(`${advice.headline}${advice.actionHint}`).not.toContain('融合交叉熵');
  });

  it('does not repeat a first step whose patch is already present in config', () => {
    const { config, breakdown, plan } = context('32k');
    const stalePlan = {
      ...plan,
      steps: plan.steps.map((step, index) =>
        index === 0 ? { ...step, configPatch: { flashAttention2: true } } : step,
      ),
    };
    const advice = deriveDiagnosticAdvice(
      breakdown,
      { ...config, flashAttention2: true },
      stalePlan,
    );
    expect(advice.headline).toContain('不重复建议');
  });

  it('reports real headroom and bottleneck when all savings switches are safely enabled', () => {
    const { config, breakdown, plan } = context('8g', {
      mode: 'qlora_4bit',
      optimizer: 'paged_adamw_8bit',
      gradCheckpointing: true,
      flashAttention2: true,
      fusedCrossEntropy: true,
      expandableSegments: true,
      seqLen: 2048,
    });
    expect(breakdown.summary.isOom).toBe(false);
    expect(plan.steps).toHaveLength(0);
    const advice = deriveDiagnosticAdvice(breakdown, config, plan);
    expect(advice.headline).toContain(breakdown.summary.headRoomGib.toFixed(2));
    expect(advice.actionHint).toContain(
      breakdown.summary.bottleneckType === 'MEMORY_BOUND' ? '显存' : '算力',
    );
    expect(advice.actionHint).toContain('最大分项');
  });

  it('uses the core step value rather than hard-coded sample savings', () => {
    const { config, breakdown, plan } = context('32k');
    const advice = deriveDiagnosticAdvice(breakdown, config, plan);
    expect(advice.headline).toContain(plan.steps[0].savedGib.toFixed(2));
    expect(`${advice.headline}${advice.actionHint}`).not.toMatch(/2\.90|2\.87/);
  });

  it('derives advice from the optimizer-only patch when QLoRA is already enabled', () => {
    const { config, breakdown, plan } = context(
      '8g',
      {
        flashAttention2: true,
        fusedCrossEntropy: true,
        expandableSegments: true,
        optimizer: 'adamw_32bit',
      },
      'Qwen/Qwen2.5-14B-Instruct',
    );
    expect(config.mode).toBe('qlora_4bit');
    expect(Object.keys(plan.steps[0].configPatch)).toEqual(['optimizer']);
    const advice = deriveDiagnosticAdvice(breakdown, config, plan);
    expect(advice.headline).toContain('分页优化器');
    expect(advice.headline).toContain(plan.steps[0].savedGib.toFixed(2));
    expect(`${advice.headline}${advice.actionHint}`).not.toContain('4-bit 量化');
    expect(advice.targetCategory).toBe('gradopt');
  });

  it('describes both mode and optimizer changes from a combined first patch', () => {
    const { config, breakdown, plan } = context('32k');
    const combined = {
      ...plan,
      steps: plan.steps.map((step, index) =>
        index === 0
          ? { ...step, configPatch: { mode: 'qlora_4bit' as const, optimizer: 'paged_adamw_8bit' as const } }
          : step,
      ),
    };
    const advice = deriveDiagnosticAdvice(breakdown, config, combined);
    expect(advice.headline).toContain('4-bit 量化');
    expect(advice.headline).toContain('分页优化器');
  });

  it('does not invent a repair when an OOM config has no solver steps', () => {
    const { config, breakdown, plan } = context('32k');
    const advice = deriveDiagnosticAdvice(breakdown, config, { ...plan, steps: [] });
    expect(advice.headline).toContain('核心未找到可用手术步骤');
    expect(advice.actionHint).toContain('不虚构');
  });
});
