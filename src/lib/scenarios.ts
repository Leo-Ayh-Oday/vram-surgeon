import type { TrainingConfig } from '../core';

export type ScenarioKey = '8g' | '32k' | 'frag';

export type ScenarioPreset = {
  key: ScenarioKey;
  label: string;
  description: string;
  gpuId: string;
  modelId: string;
  config: TrainingConfig;
};

const ALL_TARGET_MODULES = [
  'q_proj',
  'k_proj',
  'v_proj',
  'o_proj',
  'gate_proj',
  'up_proj',
  'down_proj',
];

const BASE_CONFIG: TrainingConfig = {
  mode: 'qlora_4bit',
  batchSize: 1,
  seqLen: 2048,
  gradAccumSteps: 8,
  loraRank: 16,
  loraAlpha: 16,
  loraTargetModules: ALL_TARGET_MODULES,
  optimizer: 'adamw_32bit',
  gradCheckpointing: true,
  flashAttention2: false,
  fusedCrossEntropy: false,
  osEnv: 'windows_wddm',
  expandableSegments: false,
  dynamicPadding: true,
};

export const SCENARIOS: Record<ScenarioKey, ScenarioPreset> = {
  '8g': {
    key: '8g',
    label: '8G 爆显存抢救',
    description: 'RTX 5050 8G + Qwen2.5-7B · QLoRA 4-bit',
    gpuId: 'rtx-5050-8g',
    modelId: 'Qwen/Qwen2.5-7B-Instruct',
    config: BASE_CONFIG,
  },
  '32k': {
    key: '32k',
    label: '32K 长文本崩溃',
    description: 'RTX 4060 Ti 16G + Llama-3.1-8B · 序列 32768',
    gpuId: 'rtx-4060ti-16g',
    modelId: 'meta-llama/Llama-3.1-8B-Instruct',
    config: {
      ...BASE_CONFIG,
      mode: 'lora',
      seqLen: 32768,
      fusedCrossEntropy: true,
      expandableSegments: true,
    },
  },
  frag: {
    key: 'frag',
    label: '碎片假性 OOM',
    description: 'RTX 5050 8G · 碎片化导致的假性 OOM',
    gpuId: 'rtx-5050-8g',
    modelId: 'Qwen/Qwen2.5-7B-Instruct',
    config: BASE_CONFIG,
  },
};

export const DEFAULT_SCENARIO: ScenarioKey = '8g';

export function isScenarioKey(value: string | null): value is ScenarioKey {
  return value === '8g' || value === '32k' || value === 'frag';
}