import { createHash } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CORE_VERSION, artifactsCore } from '../adapters/core.js';
import type { Config } from '../config.js';
import { ApiError } from '../http/errors.js';
import { resolveWithinRoot, ensureDirectoryWithinRoot } from '../security/paths.js';
import { atomicWriteSync, canonicalJson } from '../storage/atomicWrite.js';
import type { GpuSpec, ModelArchitectureSpec, TrainingConfig } from '../adapters/core.js';

export const artifactIds = ['llama-factory-yaml', 'unsloth-python', 'launch-shell', 'launch-powershell', 'checklist'] as const;
export type ArtifactId = typeof artifactIds[number];

export const artifactMetadataSchema = z.object({
  id: z.enum(artifactIds),
  fileName: z.string(),
  mediaType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  coreVersion: z.string(),
}).strict();
export type ArtifactMetadata = z.infer<typeof artifactMetadataSchema>;

export const artifactManifestSchema = z.object({
  schemaVersion: z.literal('vram-artifacts/1'),
  jobId: z.string().uuid(),
  attemptNumber: z.number().int().positive(),
  artifacts: z.array(artifactMetadataSchema).length(artifactIds.length),
}).strict();

const definitions: Record<ArtifactId, { fileName: string; mediaType: string }> = {
  'llama-factory-yaml': { fileName: 'llama_factory.yaml', mediaType: 'application/yaml' },
  'unsloth-python': { fileName: 'train_unsloth.py', mediaType: 'text/x-python' },
  'launch-shell': { fileName: 'launch.sh', mediaType: 'text/x-shellscript' },
  'launch-powershell': { fileName: 'launch.ps1', mediaType: 'text/plain' },
  checklist: { fileName: 'checklist.json', mediaType: 'application/json' },
};

function corrupt(): ApiError {
  return new ApiError(500, 'STORAGE_CORRUPT', 'Storage is corrupt; service fails closed.');
}

export function attemptDirectory(config: Config, jobId: string, directoryName: string): string {
  return ensureDirectoryWithinRoot(config.artifactRoot, ['jobs', jobId, 'attempts', directoryName]);
}

function digest(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function persistAttemptArtifacts(
  config: Config,
  jobId: string,
  attemptNumber: number,
  directoryName: string,
  gpu: GpuSpec,
  model: ModelArchitectureSpec,
  training: TrainingConfig,
): ArtifactMetadata[] {
  const directory = attemptDirectory(config, jobId, directoryName);
  const generated = artifactsCore(gpu, model, training).artifacts;
  const contents: Record<ArtifactId, string> = {
    'llama-factory-yaml': generated.llamaFactoryYaml,
    'unsloth-python': generated.unslothPythonScript,
    'launch-shell': generated.launchShellScript,
    'launch-powershell': generated.launchPowerShellScript,
    checklist: `${canonicalJson(generated.checklist)}\n`,
  };
  const artifacts = artifactIds.map((id): ArtifactMetadata => {
    const content = contents[id];
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > config.artifactMaxBytes) throw new ApiError(422, 'ARTIFACT_TOO_LARGE', 'A generated artifact exceeds the configured size limit.');
    atomicWriteSync(path.join(directory, definitions[id].fileName), content);
    return { id, ...definitions[id], sizeBytes: bytes, sha256: digest(content), coreVersion: CORE_VERSION };
  });
  atomicWriteSync(path.join(directory, 'manifest.json'), `${canonicalJson({ schemaVersion: 'vram-artifacts/1', jobId, attemptNumber, artifacts })}\n`);
  return artifacts;
}

export function verifyAttemptArtifacts(config: Config, jobId: string, attemptNumber: number, directoryName: string, expected: readonly ArtifactMetadata[]): void {
  const directory = attemptDirectory(config, jobId, directoryName);
  const manifestPath = path.join(directory, 'manifest.json');
  try {
    const manifest = artifactManifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown);
    if (manifest.jobId !== jobId || manifest.attemptNumber !== attemptNumber || canonicalJson(manifest.artifacts) !== canonicalJson(expected)) throw corrupt();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw corrupt();
  }
  for (const artifact of expected) {
    const filePath = path.join(directory, artifact.fileName);
    const stats = lstatSync(filePath, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile() || stats.isSymbolicLink() || stats.size !== artifact.sizeBytes) throw corrupt();
    const resolved = resolveWithinRoot(directory, artifact.fileName);
    let content: Buffer;
    try {
      const descriptor = openSync(resolved.absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        if (!fstatSync(descriptor).isFile()) throw corrupt();
        content = readFileSync(descriptor);
      } finally { closeSync(descriptor); }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw corrupt();
    }
    if (content.length !== artifact.sizeBytes || digest(content) !== artifact.sha256) throw corrupt();
  }
}

export function readAttemptArtifact(config: Config, jobId: string, attemptNumber: number, directoryName: string, artifacts: readonly ArtifactMetadata[], id: ArtifactId): { content: Buffer; metadata: ArtifactMetadata } {
  const metadata = artifacts.find((artifact) => artifact.id === id);
  if (metadata === undefined) throw new ApiError(404, 'ARTIFACT_NOT_FOUND', 'Artifact not found.');
  verifyAttemptArtifacts(config, jobId, attemptNumber, directoryName, artifacts);
  const directory = realpathSync(attemptDirectory(config, jobId, directoryName));
  const resolved = resolveWithinRoot(directory, metadata.fileName);
  let descriptor: number;
  try { descriptor = openSync(resolved.absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); }
  catch { throw corrupt(); }
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile() || stats.size > config.artifactMaxBytes) throw corrupt();
    const content = readFileSync(descriptor);
    if (digest(content) !== metadata.sha256) throw corrupt();
    return { content, metadata };
  } finally { closeSync(descriptor); }
}
