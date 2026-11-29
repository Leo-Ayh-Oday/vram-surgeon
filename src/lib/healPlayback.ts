import type { SurgicalPlan, TrainingConfig } from '../core';

export type HealPlaybackState =
  | { status: 'idle' }
  | { status: 'playing'; plan: SurgicalPlan; nextStepIndex: number }
  | { status: 'paused'; plan: SurgicalPlan; nextStepIndex: number }
  | { status: 'complete'; plan: SurgicalPlan; nextStepIndex: number };

export const HEAL_STEP_INTERVAL_MS = 720;

export function trainingConfigsEqual(left: TrainingConfig, right: TrainingConfig): boolean {
  const keys = Object.keys(left) as Array<keyof TrainingConfig>;
  return keys.every((key) => {
    if (key === 'loraTargetModules') {
      return (
        left.loraTargetModules.length === right.loraTargetModules.length &&
        left.loraTargetModules.every((value, index) => value === right.loraTargetModules[index])
      );
    }
    return left[key] === right[key];
  });
}

export function beginHealPlayback(plan: SurgicalPlan): HealPlaybackState {
  return plan.steps.length === 0
    ? { status: 'complete', plan, nextStepIndex: 0 }
    : { status: 'playing', plan, nextStepIndex: 0 };
}

export function pauseHealPlayback(
  playback: Extract<HealPlaybackState, { status: 'playing' }>,
): Extract<HealPlaybackState, { status: 'paused' }> {
  return { status: 'paused', plan: playback.plan, nextStepIndex: playback.nextStepIndex };
}

export function resumeHealPlayback(
  playback: Extract<HealPlaybackState, { status: 'paused' }>,
): Extract<HealPlaybackState, { status: 'playing' }> {
  return { status: 'playing', plan: playback.plan, nextStepIndex: playback.nextStepIndex };
}

export function applyNextHealStep(
  playback: Extract<HealPlaybackState, { status: 'playing' | 'paused' }>,
  currentConfig: TrainingConfig,
): { playback: HealPlaybackState; config: TrainingConfig } {
  if (playback.status !== 'playing' && playback.status !== 'paused') {
    throw new Error('当前没有正在播放的手术步骤。');
  }
  const step = playback.plan.steps[playback.nextStepIndex];
  if (!step) {
    throw new Error('手术步骤索引越界。');
  }
  const config: TrainingConfig = {
    ...currentConfig,
    ...step.configPatch,
    loraTargetModules:
      step.configPatch.loraTargetModules === undefined
        ? [...currentConfig.loraTargetModules]
        : [...step.configPatch.loraTargetModules],
  };
  const nextStepIndex = playback.nextStepIndex + 1;
  const complete = nextStepIndex === playback.plan.steps.length;
  if (complete && !trainingConfigsEqual(config, playback.plan.healedConfig)) {
    throw new Error('SurgicalPlan.steps 的最终配置与 healedConfig 不一致。');
  }
  return {
    config,
    playback: complete
      ? { status: 'complete', plan: playback.plan, nextStepIndex }
      : { status: playback.status, plan: playback.plan, nextStepIndex },
  };
}

export function completeHealPlayback(
  playback: Extract<HealPlaybackState, { status: 'playing' | 'paused' | 'complete' }>,
): Extract<HealPlaybackState, { status: 'complete' }> {
  return { status: 'complete', plan: playback.plan, nextStepIndex: playback.plan.steps.length };
}
