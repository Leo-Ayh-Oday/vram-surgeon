import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { canonicalizeNearestExisting } from './security/paths.js';

function absolutePath(value: string): string {
  if (value.includes('\0') || value.trim() === '') throw new Error('INVALID_CONFIG_PATH');
  return path.resolve(value);
}

function existingOrNearest(value: string): string {
  return canonicalizeNearestExisting(value);
}

function assertOutsideRepository(value: string, repositoryRoot: string): void {
  const canonicalRepository = canonicalizeNearestExisting(repositoryRoot);
  const canonicalValue = existingOrNearest(value);
  if (canonicalValue === canonicalRepository || canonicalValue.startsWith(`${canonicalRepository}${path.sep}`)) {
    throw new Error('RUNTIME_ROOT_OUTSIDE_REPOSITORY_REQUIRED');
  }
}

export interface Config {
  host: '127.0.0.1';
  port: number;
  token: string;
  generatedToken: boolean;
  home: string;
  workspaceRoot: string;
  datasetRoots: readonly string[];
  modelRoots: readonly string[];
  outputRoot: string;
  artifactRoot: string;
  corsOrigins: readonly string[];
  bodyLimit: number;
  probePython: string;
  probePath: string;
  trainingPython: string;
  maxGpuJobs: number;
  trainingTimeoutMs: number;
  logLimitBytes: number;
  artifactMaxBytes: number;
  eventMaxEvents: number;
  eventMaxBytes: number;
  eventSegmentMaxEvents: number;
  eventSegmentMaxBytes: number;
  eventBatchMaxEvents: number;
  eventBatchDelayMs: number;
  sseMaxConnections: number;
  sseReplayMaxBytes: number;
  sseQueueMaxBytes: number;
  processRecoveryTimeoutMs: number;
  repositoryRoot: string;
  hfNetworkAllowed: boolean;
  hfMirrorAllowed: boolean;
}

function boundedInteger(environment: NodeJS.ProcessEnv, name: string, fallback: number, minimum: number, maximum: number): number {
  const value = Number(environment[name] ?? fallback);
  if (!Number.isInteger(value) || value < minimum || value > maximum) throw new Error(`${name}_INVALID`);
  return value;
}

function splitRoots(value: string | undefined, fallback: string): string[] {
  const values = value === undefined || value.trim() === '' ? [fallback] : value.split(path.delimiter);
  return values.map(absolutePath);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const host = env.HOST ?? '127.0.0.1';
  if (host !== '127.0.0.1') throw new Error('HOST_MUST_BE_LOOPBACK');
  const port = Number(env.PORT ?? '4178');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT_INVALID');
  const configuredToken = env.VRAM_SURGEON_TOKEN;
  if (configuredToken !== undefined && configuredToken.length < 24) throw new Error('TOKEN_TOO_SHORT');
  const token = configuredToken ?? randomBytes(32).toString('base64url');
  const home = absolutePath(env.VRAM_SURGEON_HOME ?? path.join(homedir(), '.vram-surgeon'));
  const repositoryRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  if (home === repositoryRoot || home.startsWith(`${repositoryRoot}${path.sep}`)) {
    throw new Error('HOME_OUTSIDE_REPOSITORY_REQUIRED');
  }
  const workspaceRoot = absolutePath(env.VRAM_SURGEON_WORKSPACE_ROOT ?? path.join(home, 'workspace'));
  const datasetRoots = splitRoots(env.VRAM_SURGEON_DATASET_ROOTS, path.join(home, 'datasets'));
  const modelRoots = splitRoots(env.VRAM_SURGEON_MODEL_ROOTS, path.join(home, 'models'));
  const outputRoot = absolutePath(env.VRAM_SURGEON_OUTPUT_ROOT ?? path.join(home, 'outputs'));
  const artifactRoot = absolutePath(env.VRAM_SURGEON_ARTIFACT_ROOT ?? path.join(home, 'artifacts'));
  const corsOrigins = (env.VRAM_SURGEON_CORS_ORIGINS ?? 'http://localhost:4173,http://127.0.0.1:4173')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  const originSchema = z.string().url();
  if (corsOrigins.length === 0 || corsOrigins.some((origin) => !originSchema.safeParse(origin).success || origin.includes('*'))) {
    throw new Error('CORS_ORIGINS_INVALID');
  }
  const bodyLimit = z.coerce.number().int().positive().max(3 * 1024 * 1024).catch(3 * 1024 * 1024)
    .parse(env.VRAM_SURGEON_BODY_LIMIT_BYTES);
  const probePython = env.VRAM_SURGEON_PROBE_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
  if (!/^(?:[A-Za-z]:[\\/]|\/|\\\\)?[^\u0000-\u001f\u007f]+$/.test(probePython) || probePython.includes('"')) throw new Error('PROBE_PYTHON_INVALID');
  const trainingPython = env.VRAM_SURGEON_TRAIN_PYTHON ?? probePython;
  if (!/^(?:[A-Za-z]:[\\/]|\/|\\\\)?[^\u0000-\u001f\u007f]+$/.test(trainingPython) || trainingPython.includes('"')) throw new Error('TRAIN_PYTHON_INVALID');
  const maxGpuJobs = boundedInteger(env, 'VRAM_SURGEON_MAX_GPU_JOBS', 1, 1, 32);
  const trainingTimeoutMs = boundedInteger(env, 'VRAM_SURGEON_TRAINING_TIMEOUT_MS', 3_600_000, 1, 86_400_000);
  const logLimitBytes = boundedInteger(env, 'VRAM_SURGEON_LOG_LIMIT_BYTES', 1024 * 1024, 1024, 16 * 1024 * 1024);
  const artifactMaxBytes = boundedInteger(env, 'VRAM_SURGEON_ARTIFACT_MAX_BYTES', 16 * 1024 * 1024, 1024, 64 * 1024 * 1024);
  const eventMaxEvents = boundedInteger(env, 'VRAM_SURGEON_EVENT_MAX_EVENTS', 4096, 16, 100_000);
  const eventMaxBytes = boundedInteger(env, 'VRAM_SURGEON_EVENT_MAX_BYTES', 16 * 1024 * 1024, 256 * 1024, 256 * 1024 * 1024);
  const eventSegmentMaxEvents = boundedInteger(env, 'VRAM_SURGEON_EVENT_SEGMENT_MAX_EVENTS', 512, 1, eventMaxEvents);
  const eventSegmentMaxBytes = boundedInteger(env, 'VRAM_SURGEON_EVENT_SEGMENT_MAX_BYTES', 1024 * 1024, 128 * 1024, eventMaxBytes);
  const eventBatchMaxEvents = boundedInteger(env, 'VRAM_SURGEON_EVENT_BATCH_MAX_EVENTS', 64, 1, 512);
  const eventBatchDelayMs = boundedInteger(env, 'VRAM_SURGEON_EVENT_BATCH_DELAY_MS', 25, 1, 1000);
  const sseMaxConnections = boundedInteger(env, 'VRAM_SURGEON_SSE_MAX_CONNECTIONS', 32, 1, 256);
  const sseReplayMaxBytes = boundedInteger(env, 'VRAM_SURGEON_SSE_REPLAY_MAX_BYTES', 1024 * 1024, 1024, 16 * 1024 * 1024);
  const sseQueueMaxBytes = boundedInteger(env, 'VRAM_SURGEON_SSE_QUEUE_MAX_BYTES', 256 * 1024, 1024, 4 * 1024 * 1024);
  const processRecoveryTimeoutMs = boundedInteger(env, 'VRAM_SURGEON_PROCESS_RECOVERY_TIMEOUT_MS', 10_000, 100, 120_000);
  const hfNetworkAllowed = env.VRAM_SURGEON_HF_ALLOW_NETWORK === 'true';
  const hfMirrorAllowed = env.VRAM_SURGEON_HF_ALLOW_MIRROR === 'true';
  for (const root of [home, workspaceRoot, outputRoot, artifactRoot]) {
    assertOutsideRepository(root, repositoryRoot);
  }
  for (const root of [home, workspaceRoot, outputRoot, artifactRoot, ...datasetRoots, ...modelRoots]) {
    mkdirSync(root, { recursive: true });
  }
  const config: Config = {
    host, port, token, generatedToken: configuredToken === undefined,
    home: existingOrNearest(home), workspaceRoot: existingOrNearest(workspaceRoot),
    datasetRoots: datasetRoots.map(existingOrNearest), modelRoots: modelRoots.map(existingOrNearest),
    outputRoot: existingOrNearest(outputRoot), artifactRoot: existingOrNearest(artifactRoot),
    corsOrigins, bodyLimit, probePython, probePath: path.join(repositoryRoot, 'python-probe', 'vram_telemetry_probe.py'),
    trainingPython, maxGpuJobs, trainingTimeoutMs, logLimitBytes, artifactMaxBytes,
    eventMaxEvents, eventMaxBytes, eventSegmentMaxEvents, eventSegmentMaxBytes, eventBatchMaxEvents, eventBatchDelayMs,
    sseMaxConnections, sseReplayMaxBytes, sseQueueMaxBytes, processRecoveryTimeoutMs,
    repositoryRoot, hfNetworkAllowed, hfMirrorAllowed,
  };
  return config;
}
