import { describe, expect, it } from 'vitest';
import {
  computeVramBreakdown,
  getGpuById,
  getModelById,
  solveAutoHeal,
  type SurgicalPlan,
  type TrainingConfig,
} from '../../src/core';
import { SCENARIOS } from '../../src/lib/scenarios';
import {
  createInitialWorkbenchState,
  workbenchReducer,
} from '../../src/lib/workbench';
import {
  applyNextHealStep,
  beginHealPlayback,
  completeHealPlayback,
  pauseHealPlayback,
  resumeHealPlayback,
  trainingConfigsEqual,
  type HealPlaybackState,
} from '../../src/lib/healPlayback';

function planForScenario(key: '8g' | '32k' | 'frag'): SurgicalPlan {
  const preset = SCENARIOS[key];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error('测试预设缺失');
  }
  return solveAutoHeal(gpu, model, preset.config);
}

function playAll(plan: SurgicalPlan, initial: TrainingConfig): TrainingConfig {
  let playback: HealPlaybackState = beginHealPlayback(plan);
  let config = initial;
  while (playback.status === 'playing') {
    const next = applyNextHealStep(playback, config);
    playback = next.playback;
    config = next.config;
  }
  return config;
}

describe('SurgicalPlan playback state machine', () => {
  it('applies configPatch in order and reaches exactly healedConfig', () => {
    const plan = planForScenario('32k');
    const preset = SCENARIOS['32k'];
    const gpu = getGpuById(preset.gpuId);
    const model = getModelById(preset.modelId);
    if (!gpu || !model) {
      throw new Error('测试预设缺失');
    }
    expect(plan.steps.length).toBeGreaterThan(1);

    let playback: HealPlaybackState = beginHealPlayback(plan);
    let config = preset.config;
    const observed: number[] = [];

    while (playback.status === 'playing') {
      const step = playback.plan.steps[playback.nextStepIndex];
      observed.push(step.stepIndex);
      const before = computeVramBreakdown(gpu, model, config);
      expect(before.summary.totalReservedPeakGib).toBeCloseTo(step.beforeGib, 10);

      const next = applyNextHealStep(playback, config);
      config = next.config;
      playback = next.playback;
      const after = computeVramBreakdown(gpu, model, config);
      expect(after.summary.totalReservedPeakGib).toBeCloseTo(step.afterGib, 10);
    }

    expect(observed).toEqual(plan.steps.map((step) => step.stepIndex));
    if (playback.status === 'idle') {
      throw new Error('播放意外回到 idle');
    }
    expect(playback.status).toBe('complete');
    expect(trainingConfigsEqual(config, plan.healedConfig)).toBe(true);
    expect(playback.nextStepIndex).toBe(plan.steps.length);
  });

  it('reduces motion by completing the same plan without dropping its bill', () => {
    const plan = planForScenario('8g');
    const playback = beginHealPlayback(plan);
    if (playback.status === 'idle') {
      throw new Error('播放未启动');
    }
    const completed = completeHealPlayback(playback);
    expect(completed.status).toBe('complete');
    expect(completed.plan).toBe(plan);
    expect(completed.plan.steps).toHaveLength(plan.steps.length);
    expect(completed.nextStepIndex).toBe(plan.steps.length);
  });

  it('starts a fresh plan after interruption without reverting the current config', () => {
    const oldPlan = planForScenario('32k');
    const original = SCENARIOS['32k'].config;
    const initialPlayback = beginHealPlayback(oldPlan);
    if (initialPlayback.status !== 'playing') {
      throw new Error('播放未启动');
    }
    const first = applyNextHealStep(initialPlayback, original);
    if (first.playback.status !== 'playing') {
      throw new Error('测试需要至少两步计划');
    }
    const interrupted: TrainingConfig = {
      ...first.config,
      loraAlpha: first.config.loraAlpha + 1,
    };
    const preset = SCENARIOS['32k'];
    const gpu = getGpuById(preset.gpuId);
    const model = getModelById(preset.modelId);
    if (!gpu || !model) {
      throw new Error('测试预设缺失');
    }
    const freshPlan = solveAutoHeal(gpu, model, interrupted);

    expect(freshPlan).not.toBe(oldPlan);
    expect(freshPlan.originalConfig).toEqual(interrupted);
    expect(playAll(freshPlan, interrupted)).toEqual(freshPlan.healedConfig);
  });

  it('retains originalConfig for rollback', () => {
    const plan = planForScenario('8g');
    expect(plan.originalConfig).toEqual(SCENARIOS['8g'].config);
    expect(trainingConfigsEqual(plan.originalConfig, plan.healedConfig)).toBe(false);
  });

  it('throws instead of silently accepting a final healedConfig mismatch', () => {
    const plan = planForScenario('8g');
    const inconsistent: SurgicalPlan = {
      ...plan,
      healedConfig: { ...plan.healedConfig, batchSize: plan.healedConfig.batchSize + 1 },
    };
    expect(() => playAll(inconsistent, inconsistent.originalConfig)).toThrow(
      /最终配置与 healedConfig 不一致/,
    );
  });

  it('completes immediately when the solver has no steps', () => {
    const plan = planForScenario('32k');
    const preset = SCENARIOS['32k'];
    const gpu = getGpuById(preset.gpuId);
    const model = getModelById(preset.modelId);
    if (!gpu || !model) {
      throw new Error('测试预设缺失');
    }
    const alreadySafe = solveAutoHeal(gpu, model, plan.healedConfig);
    expect(alreadySafe.steps).toHaveLength(0);
    expect(beginHealPlayback(alreadySafe)).toMatchObject({ status: 'complete', nextStepIndex: 0 });
  });

  it('pauses and resumes without dropping the current plan or step index', () => {
    const playback = beginHealPlayback(planForScenario('32k'));
    if (playback.status !== 'playing') {
      throw new Error('播放未启动');
    }
    const paused = pauseHealPlayback(playback);
    expect(paused).toEqual({ ...playback, status: 'paused' });
    expect(resumeHealPlayback(paused)).toEqual(playback);
  });

  it('single-steps a paused plan without switching back to automatic playback', () => {
    const plan = planForScenario('32k');
    const playback = beginHealPlayback(plan);
    if (playback.status !== 'playing') {
      throw new Error('播放未启动');
    }
    const paused = pauseHealPlayback(playback);
    const next = applyNextHealStep(paused, plan.originalConfig);
    expect(next.playback).toMatchObject({ status: 'paused', nextStepIndex: 1 });
    expect(next.config).toEqual({
      ...plan.originalConfig,
      ...plan.steps[0].configPatch,
    });
  });
});

describe('Workbench playback controls', () => {
  function initial32k() {
    return workbenchReducer(createInitialWorkbenchState(), { type: 'scenario', key: '32k' });
  }

  it('ignores duplicate heal starts and advances exactly once per single step', () => {
    const plan = planForScenario('32k');
    const initial = initial32k();
    const started = workbenchReducer(initial, { type: 'heal', plan });
    const duplicated = workbenchReducer(started, { type: 'heal', plan });
    expect(duplicated).toBe(started);
    const paused = workbenchReducer(duplicated, { type: 'pause-heal' });
    const stepped = workbenchReducer(paused, { type: 'step-heal' });
    expect(stepped.playback).toMatchObject({ status: 'paused', nextStepIndex: 1 });
    expect(stepped.config).toEqual({ ...plan.originalConfig, ...plan.steps[0].configPatch });
  });

  it('invalidates a paused plan after a parameter change without resetting current config', () => {
    const plan = planForScenario('32k');
    const started = workbenchReducer(initial32k(), { type: 'heal', plan });
    const paused = workbenchReducer(started, { type: 'pause-heal' });
    const stepped = workbenchReducer(paused, { type: 'step-heal' });
    const changed = workbenchReducer(stepped, { type: 'patch', patch: { seqLen: 16384 } });
    expect(changed.playback).toEqual({ status: 'idle' });
    expect(changed.config.seqLen).toBe(16384);
    expect(changed.config.mode).toBe(stepped.config.mode);
  });

  it('cancels paused work on route unmount and restores originalConfig on demand', () => {
    const plan = planForScenario('32k');
    const started = workbenchReducer(initial32k(), { type: 'heal', plan });
    const paused = workbenchReducer(started, { type: 'pause-heal' });
    expect(workbenchReducer(paused, { type: 'cancel-heal' }).playback).toEqual({ status: 'idle' });
    const restored = workbenchReducer(paused, { type: 'restore' });
    expect(restored.playback).toEqual({ status: 'idle' });
    expect(restored.config).toEqual(plan.originalConfig);
  });
});
