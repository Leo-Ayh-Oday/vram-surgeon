import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  GPU_PRESETS,
  MODEL_PRESETS,
  type GpuSpec,
  type HardwareTelemetryReport,
  type ModelArchitectureSpec,
} from '../../src/core/index.js';
import { loadConfig, type Config } from '../src/config.js';
import type { AnalysisInput } from '../src/schemas.js';

export const TEST_TOKEN = 'integration-test-token-0123456789abcdef';

export function frozenGpu(id = GPU_PRESETS[0]?.id): GpuSpec {
  const gpu = GPU_PRESETS.find((candidate) => candidate.id === id);
  if (gpu === undefined) throw new Error(`Missing frozen GPU fixture: ${id}`);
  return structuredClone(gpu);
}

export function frozenModel(id = MODEL_PRESETS[0]?.modelId): ModelArchitectureSpec {
  const model = MODEL_PRESETS.find((candidate) => candidate.modelId === id);
  if (model === undefined) throw new Error(`Missing frozen model fixture: ${id}`);
  return structuredClone(model);
}

export function trainingConfig(): AnalysisInput['config'] {
  return {
    mode: 'qlora_4bit',
    batchSize: 1,
    seqLen: 1024,
    gradAccumSteps: 4,
    loraRank: 16,
    loraAlpha: 32,
    loraTargetModules: ['q_proj', 'k_proj', 'v_proj', 'o_proj'],
    optimizer: 'paged_adamw_8bit',
    gradCheckpointing: true,
    flashAttention2: true,
    fusedCrossEntropy: true,
    osEnv: 'linux_headless',
    expandableSegments: true,
    dynamicPadding: false,
  };
}

export function analysisInput(): AnalysisInput {
  return { gpu: frozenGpu(), model: frozenModel(), config: trainingConfig() };
}

export function hfConfig(model: ModelArchitectureSpec = frozenModel()): Record<string, unknown> {
  return {
    model_type: 'qwen2',
    architectures: ['Qwen2ForCausalLM'],
    hidden_size: model.hiddenSize,
    intermediate_size: model.intermediateSize,
    num_hidden_layers: model.numHiddenLayers,
    num_attention_heads: model.numAttentionHeads,
    num_key_value_heads: model.numKeyValueHeads,
    head_dim: model.headDim,
    vocab_size: model.vocabSize,
    tie_word_embeddings: model.tieWordEmbeddings,
    max_position_embeddings: model.maxPositionEmbeddings,
  };
}

export function telemetryFixture(
  probeVersion = 'vram-surgeon-probe/1.0.0',
  gpu: GpuSpec = frozenGpu(),
): HardwareTelemetryReport {
  return {
    schemaVersion: 'vram-telemetry/1',
    probeVersion,
    capturedAtUtc: '2026-11-27T10:00:00.000Z',
    gpu: {
      name: gpu.name,
      driverVersion: '570.00',
      cudaRuntimeVersion: '12.8',
      totalCapacityGib: gpu.vramGb,
      computeCapability: '12.0',
    },
    torch: {
      torchVersion: '2.8.0',
      cudaAvailable: true,
      allocatorBackend: 'native',
      expandableSegmentsEnabled: true,
    },
    os: {
      platform: 'linux',
      osEnv: 'linux_headless',
      displayAttached: false,
      driverModel: 'unknown',
    },
    calibration: {
      cudaContextGib: 0.65,
      emptyProcessBaselineGib: 0.7,
      fragmentationRatio: 0.035,
      measuredBandwidthGbPerSec: null,
    },
    samples: [
      {
        stepIndex: 0,
        phase: 'weights_load',
        allocatedGib: 1.2,
        reservedGib: 1.3,
        maxAllocatedGib: 1.2,
        maxReservedGib: 1.3,
        deviceFreeGib: 6.7,
      },
      {
        stepIndex: 1,
        phase: 'forward',
        allocatedGib: 3.4,
        reservedGib: 3.8,
        maxAllocatedGib: 3.6,
        maxReservedGib: 3.8,
        deviceFreeGib: 4.2,
      },
    ],
  };
}

export interface TestEnvironment {
  readonly root: string;
  readonly config: Config;
  readonly authorization: string;
  readonly allowedOrigin: string;
}

export function createTestEnvironment(options: { bodyLimit?: number } = {}): TestEnvironment {
  const root = mkdtempSync(path.join(tmpdir(), 'vram-surgeon-integration-'));
  const home = path.join(root, 'home');
  const dataset = path.join(root, 'datasets');
  const model = path.join(root, 'models');
  const workspace = path.join(root, 'workspace');
  for (const directory of [dataset, model, workspace]) mkdirSync(directory, { recursive: true });
  const config = loadConfig({
    HOST: '127.0.0.1',
    PORT: '4178',
    VRAM_SURGEON_HOME: home,
    VRAM_SURGEON_DATASET_ROOTS: dataset,
    VRAM_SURGEON_MODEL_ROOTS: model,
    VRAM_SURGEON_WORKSPACE_ROOT: workspace,
    VRAM_SURGEON_OUTPUT_ROOT: path.join(root, 'outputs'),
    VRAM_SURGEON_ARTIFACT_ROOT: path.join(root, 'artifacts'),
    VRAM_SURGEON_TOKEN: TEST_TOKEN,
    VRAM_SURGEON_CORS_ORIGINS: 'http://127.0.0.1:4173',
    VRAM_SURGEON_BODY_LIMIT_BYTES: String(options.bodyLimit ?? 1024 * 1024),
    VRAM_SURGEON_HF_ALLOW_NETWORK: 'false',
    VRAM_SURGEON_PROBE_PYTHON: process.platform === 'win32' ? 'python' : 'python3',
  });
  return {
    root,
    config,
    authorization: `Bearer ${TEST_TOKEN}`,
    allowedOrigin: config.corsOrigins[0] ?? 'http://127.0.0.1:4173',
  };
}

export function seedModelConfig(config: Config, model: ModelArchitectureSpec = frozenModel()): string {
  const directory = path.join(config.modelRoots[0] ?? '', 'fixture-model');
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'config.json');
  writeFileSync(file, JSON.stringify(hfConfig(model)), 'utf8');
  return 'fixture-model/config.json';
}

export function seedDatasetFiles(config: Config): string {
  const directory = path.join(config.datasetRoots[0] ?? '', 'fixture-dataset');
  mkdirSync(directory, { recursive: true });
  for (const [index, content] of [
    '{"text":"training one"}\n',
    '{"text":"training two and more text"}\n',
    '{"text":"validation sample"}\n',
    '{"text":"test sample"}\n',
  ].entries()) writeFileSync(path.join(directory, `${String(index).padStart(2, '0')}.jsonl`), content, 'utf8');
  return 'fixture-dataset';
}
