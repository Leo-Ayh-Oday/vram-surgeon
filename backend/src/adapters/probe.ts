import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { resolveWithinRoot, ensureDirectoryWithinRoot } from '../security/paths.js';

export interface ProbeResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
}

export type ProbeRunner = (executable: string, args: string[], options: {
  cwd: string;
  env: Readonly<Record<string, string>>;
  shell: false;
  timeout: number;
}) => Promise<ProbeResult>;

export type ProcessTerminator = (pid: number) => void;

export function createProcessTerminator(platform: NodeJS.Platform, spawnImplementation: (command: string, args: string[], options: { shell: false; stdio: 'ignore' }) => ChildProcess): ProcessTerminator {
  return (pid) => {
    if (!Number.isInteger(pid) || pid <= 0) return;
    if (platform === 'win32') {
      const taskkill = spawnImplementation('taskkill', ['/PID', String(pid), '/T', '/F'], { shell: false, stdio: 'ignore' });
      taskkill.on('error', () => undefined);
    } else {
      if (platform === process.platform) process.kill(-pid, 'SIGKILL');
    }
  };
}

export const terminateProcessTree: ProcessTerminator = createProcessTerminator(process.platform, spawn);

export const defaultProbeRunner: ProbeRunner = (executable, args, options) => new Promise((resolve, reject) => {
  const child = spawn(executable, args, {
    cwd: options.cwd,
    env: options.env,
    shell: false,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    if (child.pid !== undefined) terminateProcessTree(child.pid);
    reject(new Error('PROBE_UNAVAILABLE'));
  }, options.timeout);
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    if (Buffer.byteLength(stdout) > 2 * 1024 * 1024) {
      if (!settled) {
        settled = true;
        if (child.pid !== undefined) terminateProcessTree(child.pid);
        reject(new Error('PROBE_FAILED'));
      }
    }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-64 * 1024);
  });
  child.on('error', (error) => {
    clearTimeout(timer);
    if (!settled) reject(new Error('PROBE_UNAVAILABLE'));
    void error;
  });
  child.on('close', (exitCode, signal) => {
    clearTimeout(timer);
    if (settled) return;
    settled = true;
    resolve({ stdout, stderr, exitCode, signal });
  });
});

export interface ProbeExecution {
  report: unknown;
  mock: false;
  probeExecutable: string;
  probeSha256: string;
}

export async function executeTelemetryProbe(
  config: Config,
  model: { modelId: string; hiddenSize: number; numHiddenLayers: number; vocabSize: number; numAttentionHeads: number; numKeyValueHeads: number; intermediateSize: number; headDim: number },
  training: { seqLen: number; batchSize: number },
  requestedCwd: string,
  bandwidth: boolean,
  runner: ProbeRunner = defaultProbeRunner,
): Promise<ProbeExecution> {
  const cwd = resolveWithinRoot(config.workspaceRoot, requestedCwd, true).absolute;
  const probeRoot = resolveWithinRoot(config.artifactRoot, '.', true).root;
  const outputDirectory = ensureDirectoryWithinRoot(probeRoot, ['probes']);
  const output = path.join(outputDirectory, `${randomUUID()}.json`);
  const args = [
    config.probePath,
    '--model-id', model.modelId,
    '--hidden-size', String(model.hiddenSize),
    '--num-layers', String(model.numHiddenLayers),
    '--vocab-size', String(model.vocabSize),
    '--num-heads', String(model.numAttentionHeads),
    '--num-kv-heads', String(model.numKeyValueHeads),
    '--intermediate-size', String(model.intermediateSize),
    '--head-dim', String(model.headDim),
    '--seq-len', String(training.seqLen),
    '--batch-size', String(training.batchSize),
    '--output', output,
  ];
  if (bandwidth) args.push('--bandwidth');
  const result = await runner(config.probePython, args, {
    cwd,
    env: {
      PATH: process.env.PATH ?? '',
      SystemRoot: process.env.SystemRoot ?? '',
      WINDIR: process.env.WINDIR ?? '',
      TEMP: process.env.TEMP ?? '',
      TMP: process.env.TMP ?? '',
      PYTHONIOENCODING: 'utf-8',
      CUDA_VISIBLE_DEVICES: '0',
    },
    shell: false,
    timeout: 120_000,
  });
  if (result.exitCode !== 0) throw new Error('PROBE_UNAVAILABLE');
  try {
    return { report: JSON.parse(result.stdout) as unknown, mock: false, probeExecutable: config.probePython, probeSha256: '996895d1454bd90d01388a6f641c35451d56d1b0f16ca1b28d6cdad0e10607cd' };
  } catch {
    throw new Error('PROBE_FAILED');
  }
}
