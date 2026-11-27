import { readFileSync, statSync } from 'node:fs';
import type { Config } from '../config.js';
import { findDatasetRoot } from '../security/paths.js';
import { normalizeModelConfig, resolveGpu, resolveModel, coreMetadata } from '../adapters/core.js';
import { fetchPublicModelConfig, validatePublicRepoId } from '../security/network.js';
import type { modelParseSchema } from '../schemas.js';
import type { z } from 'zod';

export async function parseModel(config: Config, input: z.infer<typeof modelParseSchema>, fetchImplementation?: typeof fetch) {
  if (input.mode === 'local') {
    if (input.content !== undefined) {
      return { model: normalizeModelConfig(JSON.parse(input.content) as Record<string, unknown>, input.modelId ?? 'local/custom'), source: 'inline', ...coreMetadata };
    }
    const filePath = input.filePath;
    if (filePath === undefined) throw new Error('INVALID_CONFIG');
    let located: { root: string; absolute: string } | undefined;
    for (const root of config.modelRoots) {
      try {
        located = findDatasetRoot([root], filePath);
        break;
      } catch (error) {
        if ((error as Error).message !== 'PATH_NOT_FOUND') throw error;
      }
    }
    if (located === undefined) throw new Error('PATH_NOT_FOUND');
    if (statSync(located.absolute).size > 1024 * 1024) throw new Error('INVALID_CONFIG');
    const raw: unknown = JSON.parse(readFileSync(located.absolute, 'utf8'));
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('INVALID_CONFIG');
    return { model: normalizeModelConfig(raw as Record<string, unknown>, input.modelId ?? 'local/custom'), source: 'local-file', ...coreMetadata };
  }
  const repoId = validatePublicRepoId(input.repoId ?? '');
  if (input.allowNetwork !== true || !config.hfNetworkAllowed) throw new Error('NETWORK_DISABLED');
  const raw = await fetchPublicModelConfig(repoId, fetchImplementation, config.hfMirrorAllowed);
  return { model: normalizeModelConfig(raw, repoId), source: 'huggingface', ...coreMetadata };
}

export function presetModel(id: string) {
  return resolveModel(id);
}

export function presetGpu(id: string) {
  return resolveGpu(id);
}
