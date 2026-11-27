import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { spawn } from 'node:child_process';
import { closeSync, fsyncSync, lstatSync, openSync, writeSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { createProcessTerminator } from '../../adapters/probe.js';
import { captureProcessIdentity, type ProcessIdentity } from '../processOwnership.js';
import { redactText } from '../../security/redaction.js';

export interface TrainingRunRequest {
  executable: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  timeoutMs: number;
  logLimitBytes: number;
  stdoutPath: string;
  stderrPath: string;
  secrets: readonly string[];
  identity: { instanceId: string; attemptId: string; startToken: string };
}

export interface TrainingRunHooks {
  onLog: (stream: 'stdout' | 'stderr', line: string) => void;
  onSpawn?: (identity: ProcessIdentity) => void;
}

export interface TrainingRunResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  logLimitExceeded: boolean;
  cancelled: boolean;
  spawnError: boolean;
  logError: boolean;
  telemetry: unknown;
  telemetryError: boolean;
}

export interface TrainingRunner {
  run(request: TrainingRunRequest, hooks: TrainingRunHooks, signal: AbortSignal): Promise<TrainingRunResult>;
}

interface RunnerDependencies {
  spawnImplementation?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
  platform?: NodeJS.Platform;
}

const TELEMETRY_PREFIX = 'VRAM_SURGEON_TELEMETRY=';
const MAX_LINE_BYTES = 64 * 1024;
const MAX_TELEMETRY_BYTES = 1024 * 1024;
const LOG_LIMIT_MARKER = '[log limit reached; process terminated]\n';

function openFreshLog(filePath: string): number {
  const existing = lstatSync(filePath, { throwIfNoEntry: false });
  if (existing !== undefined && (!existing.isFile() || existing.isSymbolicLink())) throw new Error('STORAGE_CORRUPT');
  return openSync(filePath, 'wx', 0o600);
}

export function createProcessRunner(dependencies: RunnerDependencies = {}): TrainingRunner {
  const spawnImplementation = dependencies.spawnImplementation ?? spawn;
  const platform = dependencies.platform ?? process.platform;
  const terminate = createProcessTerminator(platform, spawnImplementation);

  return { run: async (request: TrainingRunRequest, hooks: TrainingRunHooks, signal: AbortSignal): Promise<TrainingRunResult> => {
    if (signal.aborted) throw new Error('TRAINING_CANCELLED');
    const stdoutDescriptor = openFreshLog(request.stdoutPath);
    let stderrDescriptor: number | undefined;
    try { stderrDescriptor = openFreshLog(request.stderrPath); }
    catch (error) {
      closeSync(stdoutDescriptor);
      throw error;
    }

    let child: ChildProcess;
    try {
      child = spawnImplementation(request.executable, [...request.args], {
        cwd: request.cwd,
        env: {
        ...request.env,
        VRAM_SURGEON_INSTANCE_ID: request.identity.instanceId,
        VRAM_SURGEON_ATTEMPT_ID: request.identity.attemptId,
        VRAM_SURGEON_START_TOKEN: request.identity.startToken,
      },
        shell: false,
        detached: platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      closeSync(stdoutDescriptor);
      closeSync(stderrDescriptor);
      throw error;
    }
    try {
      if (child.pid === undefined) throw new Error('PROCESS_IDENTITY_UNAVAILABLE');
      hooks.onSpawn?.(captureProcessIdentity(child.pid, platform));
    } catch (error) {
      if (child.pid !== undefined) {
        try { terminate(child.pid); } catch { /* the process may already have exited */ }
      }
      try { child.kill('SIGKILL'); } catch { /* the process may already have exited */ }
      closeSync(stdoutDescriptor);
      closeSync(stderrDescriptor);
      throw error;
    }
    const stdout = child.stdout;
    const stderr = child.stderr;
    if (stdout === null || stderr === null) {
      closeSync(stdoutDescriptor);
      closeSync(stderrDescriptor);
      throw new Error('TRAINING_SPAWN_FAILED');
    }

    return new Promise<TrainingRunResult>((resolve) => {
      let timedOut = false;
      let logLimitExceeded = false;
      let cancelled = signal.aborted;
      let spawnError = false;
      let logError = false;
      let telemetry: unknown;
      let telemetryError = false;
      let settled = false;
      let forceTimer: NodeJS.Timeout | undefined;
      const stdoutDecoder = new StringDecoder('utf8');
      const stderrDecoder = new StringDecoder('utf8');
      const pending: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
      const written: Record<'stdout' | 'stderr', number> = { stdout: 0, stderr: 0 };
      const descriptors = { stdout: stdoutDescriptor, stderr: stderrDescriptor };

      const finish = (exitCode: number | null, exitSignal: NodeJS.Signals | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(forceTimer);
        signal.removeEventListener('abort', abort);
        try {
          flush('stdout');
          flush('stderr');
        } catch {
          logError = true;
        }
        for (const descriptor of Object.values(descriptors)) {
          try { fsyncSync(descriptor); } catch { logError = true; }
          try { closeSync(descriptor); } catch { logError = true; }
        }
        resolve({ exitCode, signal: exitSignal, timedOut, logLimitExceeded, cancelled, spawnError, logError, telemetry, telemetryError });
      };

      const stop = (): void => {
        if (child.pid !== undefined) {
          try { terminate(child.pid); } catch { /* the process may already have exited */ }
        }
        if (forceTimer === undefined) {
          forceTimer = setTimeout(() => {
            try { child.kill('SIGKILL'); } catch { /* the process may already have exited */ }
          }, 2000);
          forceTimer.unref();
        }
        stdout.pause();
        stderr.pause();
      };

      const abort = (): void => {
        cancelled = true;
        stop();
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, request.timeoutMs);
      timer.unref();
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();

      const writeLine = (stream: 'stdout' | 'stderr', rawLine: string): void => {
        const line = redactText(rawLine, MAX_LINE_BYTES, request.secrets);
        const telemetryLine = stream === 'stdout' ? rawLine.trim() : '';
        if (telemetryLine.startsWith(TELEMETRY_PREFIX)) {
          const encoded = telemetryLine.slice(TELEMETRY_PREFIX.length);
          if (encoded.length > MAX_TELEMETRY_BYTES || telemetry !== undefined) {
            telemetryError = true;
            stop();
          } else {
            try { telemetry = JSON.parse(encoded) as unknown; }
            catch { telemetryError = true; stop(); }
          }
        }
        const content = `${line}\n`;
        const bytes = Buffer.byteLength(content, 'utf8');
        const remaining = request.logLimitBytes - Buffer.byteLength(LOG_LIMIT_MARKER, 'utf8') - written[stream];
        if (bytes > remaining) {
          const marker = Buffer.from(LOG_LIMIT_MARKER, 'utf8');
          appendToLog(stream, marker);
          written[stream] += marker.length;
          logLimitExceeded = true;
          hooks.onLog(stream, LOG_LIMIT_MARKER.trimEnd());
          stop();
          return;
        }
        appendToLog(stream, Buffer.from(content, 'utf8'));
        written[stream] += bytes;
        hooks.onLog(stream, line);
      };

      const appendToLog = (stream: 'stdout' | 'stderr', content: Buffer): void => {
        const descriptor = descriptors[stream];
        let offset = 0;
        while (offset < content.length) {
          const count = writeSync(descriptor, content, offset, content.length - offset);
          if (count === 0) throw new Error('LOG_WRITE_FAILED');
          offset += count;
        }
      };

      const consume = (stream: 'stdout' | 'stderr', chunk: Buffer): void => {
        if (settled || logLimitExceeded) return;
        const output = stream === 'stdout' ? stdout : stderr;
        output.pause();
        const decoder = stream === 'stdout' ? stdoutDecoder : stderrDecoder;
        pending[stream] += decoder.write(chunk);
        let newline = pending[stream].indexOf('\n');
        while (newline >= 0) {
          const line = pending[stream].slice(0, newline).replace(/\r$/, '');
          pending[stream] = pending[stream].slice(newline + 1);
          writeLine(stream, line);
          if (logLimitExceeded || telemetryError) return;
          newline = pending[stream].indexOf('\n');
        }
        if (Buffer.byteLength(pending[stream], 'utf8') > MAX_LINE_BYTES) {
          const telemetryPending = stream === 'stdout' && pending.stdout.startsWith(TELEMETRY_PREFIX)
            && Buffer.byteLength(pending.stdout, 'utf8') <= MAX_TELEMETRY_BYTES + TELEMETRY_PREFIX.length;
          if (!telemetryPending) {
            const line = pending[stream].slice(0, MAX_LINE_BYTES);
            pending[stream] = pending[stream].slice(MAX_LINE_BYTES);
            writeLine(stream, line);
          }
        }
        if (!logLimitExceeded && !telemetryError) output.resume();
      };

      function flush(stream: 'stdout' | 'stderr'): void {
        if (logLimitExceeded) return;
        const decoder = stream === 'stdout' ? stdoutDecoder : stderrDecoder;
        pending[stream] += decoder.end();
        if (pending[stream].length > 0) writeLine(stream, pending[stream].replace(/\r$/, ''));
        pending[stream] = '';
      }

      const onData = (stream: 'stdout' | 'stderr', chunk: Buffer): void => {
        try { consume(stream, chunk); }
        catch { logError = true; stop(); }
      };
      stdout.on('data', (chunk: Buffer) => onData('stdout', chunk));
      stderr.on('data', (chunk: Buffer) => onData('stderr', chunk));
      child.on('error', () => {
        spawnError = true;
        stop();
        finish(null, null);
      });
      child.on('close', (exitCode, exitSignal) => finish(exitCode, exitSignal));
    });
  } };
}
