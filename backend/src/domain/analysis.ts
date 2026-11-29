import type { GpuSpec, ModelArchitectureSpec, TrainingConfig } from '../adapters/core.js';
import { analyzeCore, artifactsCore, coreMetadata } from '../adapters/core.js';
import type { AnalysisInput } from '../schemas.js';

export function analyze(input: AnalysisInput) {
  return analyzeCore(input.gpu, input.model, input.config, input.oomLog);
}

export function previewArtifacts(input: { gpu: GpuSpec; model: ModelArchitectureSpec; config: TrainingConfig }) {
  return artifactsCore(input.gpu, input.model, input.config);
}

export { coreMetadata };
