import { parse as parseYaml } from 'yaml';
import type { ConfigPatch, FinetuneMode, OptimizerKind, TrainingConfig } from '../core';

export const OWNED_YAML_HEADER =
  '# VRAM Surgeon — LLaMA-Factory train_config.yaml (auto-generated, contract §7.2)';
export const OWNED_YAML_MAX_BYTES = 1024 * 1024;

const KNOWN_FIELDS = new Set([
  'model_name_or_path',
  'finetuning_type',
  'quantization_bit',
  'quantization_method',
  'double_quantization',
  'lora_rank',
  'lora_alpha',
  'lora_target',
  'per_device_train_batch_size',
  'gradient_accumulation_steps',
  'cutoff_len',
  'gradient_checkpointing',
  'flash_attn',
  'enable_liger_kernel',
  'optim',
  'bf16',
  'output_dir',
]);

const PRESERVED_FIELD_LABELS: Record<keyof TrainingConfig, string> = {
  mode: '微调模式',
  batchSize: '单次批次大小',
  seqLen: '序列长度',
  gradAccumSteps: '梯度累积',
  loraRank: 'LoRA 秩',
  loraAlpha: 'LoRA alpha',
  loraTargetModules: 'LoRA 目标模块',
  optimizer: '优化器',
  gradCheckpointing: '梯度检查点',
  flashAttention2: 'FlashAttention-2',
  fusedCrossEntropy: '融合交叉熵',
  osEnv: '系统环境',
  expandableSegments: '可扩展显存段',
  dynamicPadding: '动态填充',
};

export type OwnedYamlImport = {
  patch: ConfigPatch;
  preservedFields: string[];
  ignoredFields: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${field} 必须是 YAML 对象。`);
  }
  return value;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} 必须是非空字符串。`);
  }
  return value;
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new Error(`${field} 必须是布尔值。`);
  }
  return value;
}

function requirePositiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`${field} 必须是正整数。`);
  }
  return value;
}

function parseOptimizer(value: unknown): OptimizerKind {
  switch (value) {
    case 'adamw_torch':
      return 'adamw_32bit';
    case 'adamw_8bit':
    case 'paged_adamw_8bit':
    case 'sgd':
      return value;
    default:
      throw new Error(`optim 含未知优化器值：${String(value)}`);
  }
}

function parseMode(
  finetuningType: unknown,
  quantizationBit: unknown,
): FinetuneMode | null {
  if (finetuningType === undefined) {
    if (quantizationBit !== undefined) {
      throw new Error('quantization_bit 不能脱离 finetuning_type 单独解释。');
    }
    return null;
  }
  if (finetuningType === 'full') {
    if (quantizationBit !== undefined) {
      throw new Error('full 模式不能同时携带 quantization_bit。');
    }
    return 'full';
  }
  if (finetuningType !== 'lora') {
    throw new Error(`finetuning_type 不支持：${String(finetuningType)}`);
  }
  if (quantizationBit === undefined) {
    return 'lora';
  }
  if (quantizationBit === 4 || quantizationBit === 8) {
    return quantizationBit === 4 ? 'qlora_4bit' : 'qlora_8bit';
  }
  throw new Error(`quantization_bit 只支持 4 或 8，实际为 ${String(quantizationBit)}`);
}

function parseLoraTarget(value: unknown): string[] {
  const target = requireString(value, 'lora_target');
  const modules = target.split(',').map((module) => module.trim()).filter((module) => module.length > 0);
  if (modules.length === 0) {
    throw new Error('lora_target 至少需要一个模块名。');
  }
  return modules;
}

export function parseOwnedLlamaFactoryYaml(content: string): OwnedYamlImport {
  if (new TextEncoder().encode(content).byteLength > OWNED_YAML_MAX_BYTES) {
    throw new Error('YAML 文件超过 1 MiB 上限。');
  }
  const firstLine = content.split(/\r?\n/, 1)[0]?.replace(/^\uFEFF/, '').trim();
  if (firstLine !== OWNED_YAML_HEADER) {
    throw new Error('不支持第三方或缺少 VRAM Surgeon 头标记的 YAML；本工具仅导入自身生成的 LLaMA-Factory YAML。');
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(content);
  } catch (error) {
    throw new Error(`YAML 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const raw = requireRecord(parsed, 'YAML 顶层');
  const unknownFields = Object.keys(raw).filter((field) => !KNOWN_FIELDS.has(field));
  if (unknownFields.length > 0) {
    throw new Error(`YAML 含未知字段，已拒绝导入：${unknownFields.join(', ')}。请使用本工具生成的文件。`);
  }

  const patch: ConfigPatch = {};
  const mode = parseMode(raw.finetuning_type, raw.quantization_bit);
  if (mode !== null) {
    patch.mode = mode;
  }
  if (raw.quantization_method !== undefined && raw.quantization_method !== 'bitsandbytes') {
    throw new Error(`quantization_method 不支持：${String(raw.quantization_method)}`);
  }
  if (raw.double_quantization !== undefined) {
    requireBoolean(raw.double_quantization, 'double_quantization');
  }
  if (raw.bf16 !== undefined) {
    requireBoolean(raw.bf16, 'bf16');
  }
  if (raw.model_name_or_path !== undefined) {
    requireString(raw.model_name_or_path, 'model_name_or_path');
  }
  if (raw.output_dir !== undefined) {
    requireString(raw.output_dir, 'output_dir');
  }

  if (raw.lora_rank !== undefined) {
    patch.loraRank = requirePositiveInteger(raw.lora_rank, 'lora_rank');
  }
  if (raw.lora_alpha !== undefined) {
    patch.loraAlpha = requirePositiveInteger(raw.lora_alpha, 'lora_alpha');
  }
  if (raw.lora_target !== undefined) {
    patch.loraTargetModules = parseLoraTarget(raw.lora_target);
  }
  if (raw.per_device_train_batch_size !== undefined) {
    patch.batchSize = requirePositiveInteger(raw.per_device_train_batch_size, 'per_device_train_batch_size');
  }
  if (raw.gradient_accumulation_steps !== undefined) {
    patch.gradAccumSteps = requirePositiveInteger(
      raw.gradient_accumulation_steps,
      'gradient_accumulation_steps',
    );
  }
  if (raw.cutoff_len !== undefined) {
    patch.seqLen = requirePositiveInteger(raw.cutoff_len, 'cutoff_len');
  }
  if (raw.gradient_checkpointing !== undefined) {
    patch.gradCheckpointing = requireBoolean(raw.gradient_checkpointing, 'gradient_checkpointing');
  }
  if (raw.flash_attn !== undefined && raw.flash_attn !== 'fa2') {
    throw new Error(`flash_attn 仅支持 fa2，实际为 ${String(raw.flash_attn)}`);
  }
  patch.flashAttention2 = raw.flash_attn === 'fa2';
  patch.fusedCrossEntropy =
    raw.enable_liger_kernel === undefined
      ? false
      : requireBoolean(raw.enable_liger_kernel, 'enable_liger_kernel');
  if (raw.optim !== undefined) {
    patch.optimizer = parseOptimizer(raw.optim);
  }

  const preservedFields = (Object.keys(PRESERVED_FIELD_LABELS) as Array<keyof TrainingConfig>)
    .filter((field) => !(field in patch))
    .map((field) => PRESERVED_FIELD_LABELS[field]);
  const ignoredFields = [
    'model_name_or_path',
    'quantization_method',
    'double_quantization',
    'bf16',
    'output_dir',
  ].filter((field) => field in raw);

  return { patch, preservedFields, ignoredFields };
}
