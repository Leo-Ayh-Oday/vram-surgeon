import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Config } from '../config.js';
import { randomUUID } from 'node:crypto';
import { coreMetadata, resolveGpu, validateTelemetry } from '../adapters/core.js';
import type { HardwareTelemetryReport } from '../adapters/core.js';
import { executeTelemetryProbe } from '../adapters/probe.js';
import { findDatasetRoot } from '../security/paths.js';
import { atomicWriteSync } from '../storage/atomicWrite.js';
import { ensureDirectoryWithinRoot, resolveWithinRoot } from '../security/paths.js';
import { telemetryImportSchema, telemetrySchema, probeSchema } from '../schemas.js';

function normalizeReport(raw: unknown): HardwareTelemetryReport {
  const parsed = telemetrySchema.parse(raw);
  const allocator = parsed.torch.allocatorBackend.toLowerCase();
  const driverModel = parsed.os.driverModel.toLowerCase();
  if (allocator !== 'native' && allocator !== 'cudamallocasync') throw new Error('TELEMETRY_SCHEMA_INVALID');
  if (!['wddm', 'tcc', 'unknown'].includes(driverModel)) throw new Error('TELEMETRY_SCHEMA_INVALID');
  const report: HardwareTelemetryReport = {
    ...parsed,
    torch: { ...parsed.torch, allocatorBackend: allocator === 'native' ? 'native' : 'cudaMallocAsync' },
    os: { ...parsed.os, driverModel: driverModel === 'wddm' ? 'wddm' : driverModel === 'tcc' ? 'tcc' : 'unknown' },
  };
  const mock = /mock/i.test(report.probeVersion);
  validateTelemetry(report, undefined, mock);
  return report;
}

function persist(config: Config, report: HardwareTelemetryReport, requestId: string): void {
  const root = resolveWithinRoot(config.home, '.', true).root;
  const directory = ensureDirectoryWithinRoot(root, ['telemetry']);
  void requestId;
  atomicWriteSync(path.join(directory, `${randomUUID()}.json`), JSON.stringify(report));
}

export function importTelemetry(config: Config, input: z.infer<typeof telemetryImportSchema>, requestId: string) {
  let content: string;
  if (input.content !== undefined) content = input.content;
  else {
    const filePath = input.filePath;
    if (filePath === undefined) throw new Error('INVALID_CONFIG');
    const located = findDatasetRoot([...config.datasetRoots, ...config.modelRoots, config.workspaceRoot], filePath);
    if (statSync(located.absolute).size > 2 * 1024 * 1024) throw new Error('TELEMETRY_VALUE_INVALID');
    content = readFileSync(located.absolute, 'utf8');
  }
  if (Buffer.byteLength(content, 'utf8') > 2 * 1024 * 1024) throw new Error('TELEMETRY_VALUE_INVALID');
  let raw: unknown;
  try { raw = JSON.parse(content) as unknown; } catch { throw new Error('TELEMETRY_SCHEMA_INVALID'); }
  const report = normalizeReport(raw);
  const gpu = input.expectedGpuId === undefined ? undefined : resolveGpu(input.expectedGpuId);
  const mock = /mock/i.test(report.probeVersion);
  validateTelemetry(report, gpu, mock);
  if (!mock) persist(config, report, requestId);
  return { report, mock, calibrationRecorded: !mock, ...coreMetadata };
}

export async function probeTelemetry(config: Config, input: z.infer<typeof probeSchema>, requestId: string) {
  const execution = await executeTelemetryProbe(config, input.model, input.config, input.cwd ?? '.', input.bandwidth);
  const report = normalizeReport(execution.report);
  validateTelemetry(report, resolveGpu(input.expectedGpuId));
  if (/mock/i.test(report.probeVersion)) throw new Error('PROBE_FAILED');
  persist(config, report, requestId);
  return { report, mock: false as const, calibrationRecorded: true as const, ...coreMetadata };
}
