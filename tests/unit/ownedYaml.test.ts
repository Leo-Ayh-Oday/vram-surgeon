import { describe, expect, it } from 'vitest';
import {
  computeVramBreakdown,
  generateArtifacts,
  getGpuById,
  getModelById,
  type FinetuneMode,
  type TrainingConfig,
} from '../../src/core';
import { SCENARIOS } from '../../src/lib/scenarios';
import {
  OWNED_YAML_HEADER,
  OWNED_YAML_MAX_BYTES,
  parseOwnedLlamaFactoryYaml,
} from '../../src/lib/ownedYaml';

function fixtures() {
  const preset = SCENARIOS['8g'];
  const gpu = getGpuById(preset.gpuId);
  const model = getModelById(preset.modelId);
  if (!gpu || !model) {
    throw new Error('测试预设缺失');
  }
  return { gpu, model, config: preset.config };
}

describe('owned LLaMA-Factory YAML import', () => {
  it('round-trips every encoded TrainingConfig field without changing unencoded fields', () => {
    const { gpu, model, config } = fixtures();
    const breakdown = computeVramBreakdown(gpu, model, config);
    const generated = generateArtifacts(model, gpu, config, breakdown).llamaFactoryYaml;

    const imported = parseOwnedLlamaFactoryYaml(generated);
    const current: TrainingConfig = {
      ...config,
      osEnv: 'linux_headless',
      expandableSegments: true,
      dynamicPadding: false,
    };
    const restored = { ...current, ...imported.patch };

    expect(restored).toEqual({
      ...config,
      osEnv: 'linux_headless',
      expandableSegments: true,
      dynamicPadding: false,
    });
    expect(restored.osEnv).toBe('linux_headless');
    expect(restored.expandableSegments).toBe(true);
    expect(restored.dynamicPadding).toBe(false);
    expect(imported.preservedFields).toEqual(
      expect.arrayContaining(['系统环境', '可扩展显存段', '动态填充']),
    );
    expect(imported.ignoredFields).toEqual(
      expect.arrayContaining([
        'model_name_or_path',
        'quantization_method',
        'double_quantization',
        'bf16',
        'output_dir',
      ]),
    );
  });

  it('restores omitted false booleans instead of preserving stale true values', () => {
    const { gpu, model, config } = fixtures();
    const importedConfig: TrainingConfig = {
      ...config,
      flashAttention2: false,
      fusedCrossEntropy: false,
    };
    const generated = generateArtifacts(
      model,
      gpu,
      importedConfig,
      computeVramBreakdown(gpu, model, importedConfig),
    ).llamaFactoryYaml;

    expect(generated).not.toContain('flash_attn:');
    expect(generated).not.toContain('enable_liger_kernel:');
    const restored = { ...config, flashAttention2: true, fusedCrossEntropy: true, ...parseOwnedLlamaFactoryYaml(generated).patch };
    expect(restored.flashAttention2).toBe(false);
    expect(restored.fusedCrossEntropy).toBe(false);
  });

  it('round-trips all fine-tuning modes', () => {
    const { gpu, model, config } = fixtures();
    const modes: FinetuneMode[] = ['full', 'lora', 'qlora_4bit', 'qlora_8bit'];
    for (const mode of modes) {
      const source: TrainingConfig = { ...config, mode, flashAttention2: true, fusedCrossEntropy: true };
      const generated = generateArtifacts(
        model,
        gpu,
        source,
        computeVramBreakdown(gpu, model, source),
      ).llamaFactoryYaml;
      const restored = { ...config, ...parseOwnedLlamaFactoryYaml(generated).patch };
      expect(restored.mode, mode).toBe(mode);
      expect(restored.flashAttention2, mode).toBe(true);
      expect(restored.fusedCrossEntropy, mode).toBe(true);
    }
  });

  it('supports full fine-tuning and BOM-prefixed owned files', () => {
    const { gpu, model, config } = fixtures();
    const full: TrainingConfig = {
      ...config,
      mode: 'full',
      optimizer: 'sgd',
      batchSize: 2,
      seqLen: 4096,
      gradCheckpointing: false,
    };
    const generated = generateArtifacts(
      model,
      gpu,
      full,
      computeVramBreakdown(gpu, model, full),
    ).llamaFactoryYaml;

    const imported = parseOwnedLlamaFactoryYaml(`\uFEFF${generated}`);

    expect(imported.patch).toMatchObject({
      mode: 'full',
      optimizer: 'sgd',
      batchSize: 2,
      seqLen: 4096,
      gradCheckpointing: false,
    });
    expect(imported.patch).not.toHaveProperty('loraRank');
  });

  it('rejects third-party YAML explicitly', () => {
    expect(() => parseOwnedLlamaFactoryYaml('model_name_or_path: third-party/model\n')).toThrow(
      /不支持.*第三方/,
    );
  });

  it('rejects unknown fields even when the ownership header is present', () => {
    expect(() =>
      parseOwnedLlamaFactoryYaml(`${OWNED_YAML_HEADER}\nunknown_training_option: true\n`),
    ).toThrow(/未知字段/);
  });

  it('rejects invalid encoded types and values', () => {
    expect(() =>
      parseOwnedLlamaFactoryYaml(`${OWNED_YAML_HEADER}\nlora_rank: "16"\n`),
    ).toThrow(/lora_rank 必须是正整数/);
    expect(() =>
      parseOwnedLlamaFactoryYaml(`${OWNED_YAML_HEADER}\nflash_attn: sdpa\n`),
    ).toThrow(/flash_attn 仅支持 fa2/);
    expect(() =>
      parseOwnedLlamaFactoryYaml(`${OWNED_YAML_HEADER}\nfinetuning_type: lora\nquantization_bit: 2\n`),
    ).toThrow(/quantization_bit 只支持 4 或 8/);
  });

  it('enforces the 1 MiB limit before parsing', () => {
    const oversized = `${OWNED_YAML_HEADER}\n#${'x'.repeat(OWNED_YAML_MAX_BYTES)}`;
    expect(() => parseOwnedLlamaFactoryYaml(oversized)).toThrow(/1 MiB/);
  });
});
