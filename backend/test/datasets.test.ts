import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { coreMetadata } from '../src/adapters/core.js';
import type { Config } from '../src/config.js';
import { allocateDataset, scanDatasets } from '../src/domain/datasets.js';
import { datasetAllocateSchema, datasetScanSchema } from '../src/schemas.js';
import { PathError } from '../src/security/paths.js';

const MAX_TOTAL_BYTES = 10 * 1024 ** 3;

let temporaryRoot: string;
let datasetRoot: string;
let config: Config;

function makeConfig(datasetRoots: readonly string[] = [datasetRoot]): Config {
  return {
    host: '127.0.0.1',
    port: 4178,
    token: 'test-token-that-is-long-enough',
    generatedToken: false,
    home: temporaryRoot,
    workspaceRoot: path.join(temporaryRoot, 'workspace'),
    datasetRoots,
    modelRoots: [path.join(temporaryRoot, 'models')],
    outputRoot: path.join(temporaryRoot, 'outputs'),
    artifactRoot: path.join(temporaryRoot, 'artifacts'),
    corsOrigins: ['http://127.0.0.1:4173'],
    bodyLimit: 1024 * 1024,
    probePython: 'python3',
    trainingPython: 'python3',
    maxGpuJobs: 1,
    trainingTimeoutMs: 60_000,
    logLimitBytes: 1024 * 1024,
    artifactMaxBytes: 16 * 1024 * 1024,
    eventMaxEvents: 4096,
    eventMaxBytes: 16 * 1024 * 1024,
    eventSegmentMaxEvents: 512,
    eventSegmentMaxBytes: 1024 * 1024,
    eventBatchMaxEvents: 64,
    eventBatchDelayMs: 25,
    sseMaxConnections: 32,
    sseReplayMaxBytes: 1024 * 1024,
    sseQueueMaxBytes: 256 * 1024,
    processRecoveryTimeoutMs: 10_000,
    probePath: path.join(temporaryRoot, 'probe.py'),
    repositoryRoot: temporaryRoot,
    hfNetworkAllowed: false,
    hfMirrorAllowed: false,
  };
}

function scanInput(overrides: z.input<typeof datasetScanSchema> = {}): z.infer<typeof datasetScanSchema> {
  return datasetScanSchema.parse(overrides);
}

function allocationInput(
  overrides: z.input<typeof datasetAllocateSchema>,
): z.infer<typeof datasetAllocateSchema> {
  return datasetAllocateSchema.parse(overrides);
}

function put(relativePath: string, content: string | Buffer): void {
  const absolute = path.join(datasetRoot, relativePath);
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error('Expected action to throw');
}

function expectedHashOrder(
  files: readonly { path: string; sizeBytes: number }[],
  seed: string,
): { path: string; sizeBytes: number }[] {
  return [...files].sort((left, right) => {
    const leftHash = createHash('sha256').update(seed).update(left.path).digest('hex');
    const rightHash = createHash('sha256').update(seed).update(right.path).digest('hex');
    return leftHash < rightHash ? -1 : leftHash > rightHash ? 1 : left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
  });
}

beforeEach(() => {
  temporaryRoot = mkdtempSync(path.join(tmpdir(), 'vram-surgeon-datasets-'));
  datasetRoot = path.join(temporaryRoot, 'datasets');
  mkdirSync(datasetRoot, { recursive: true });
  config = makeConfig();
});

afterEach(() => {
  rmSync(temporaryRoot, { recursive: true, force: true });
});

describe('scanDatasets', () => {
  it('scans deterministically, classifies extensions, and redacts the configured root', () => {
    put('z.jsonl', 'data');
    put('nested/b.csv', '12345');
    put('a.txt', 'abc');

    const result = scanDatasets(config, scanInput());

    expect(result).toEqual({
      root: 'datasets',
      files: [
        { path: 'a.txt', sizeBytes: 3, type: 'txt' },
        { path: 'nested/b.csv', sizeBytes: 5, type: 'csv' },
        { path: 'z.jsonl', sizeBytes: 4, type: 'jsonl' },
      ],
      totalBytes: 12,
      truncated: false,
      coreMetadata,
    });
    expect(JSON.stringify(result)).not.toContain(temporaryRoot);
    expect(scanDatasets(config, scanInput())).toEqual(result);
  });

  it('uses a numeric redacted label for configured roots outside the service home', () => {
    const home = path.join(temporaryRoot, 'home');
    const externalRoot = path.join(temporaryRoot, 'external-datasets');
    mkdirSync(home);
    mkdirSync(externalRoot);
    writeFileSync(path.join(externalRoot, 'data.jsonl'), 'data');
    config = { ...makeConfig([externalRoot]), home };

    const result = scanDatasets(config, scanInput({ root: 'external-datasets' }));
    expect(result.root).toBe('dataset-1');
    expect(result.files).toEqual([{ path: 'data.jsonl', sizeBytes: 4, type: 'jsonl' }]);
    expect(JSON.stringify(result)).not.toContain(temporaryRoot);
  });

  it('selects a named configured root without scanning other roots', () => {
    const alternateRoot = path.join(temporaryRoot, 'alternate');
    mkdirSync(alternateRoot);
    writeFileSync(path.join(alternateRoot, 'only.json'), '{}');
    put('not-selected.jsonl', 'data');
    config = makeConfig([datasetRoot, alternateRoot]);

    const byName = scanDatasets(config, scanInput({ root: 'alternate' }));
    const byNumericLabel = scanDatasets(config, scanInput({ root: 'dataset-2' }));

    expect(byName.root).toBe('alternate');
    expect(byName.files).toEqual([{ path: 'only.json', sizeBytes: 2, type: 'json' }]);
    expect(byNumericLabel).toEqual(byName);
    expect(thrownBy(() => scanDatasets(config, scanInput({ root: 'missing' })))).toEqual(new PathError('PATH_INVALID'));
  });

  it('supports relative scan paths, single files, and non-recursive scans', () => {
    put('nested/b.csv', '12345');
    put('nested/deeper/c.parquet', 'parquet');
    put('root.json', '{}');

    expect(scanDatasets(config, scanInput({ path: 'nested' })).files.map((file) => file.path)).toEqual([
      'nested/b.csv',
      'nested/deeper/c.parquet',
    ]);
    expect(scanDatasets(config, scanInput({ path: 'nested', recursive: false })).files).toEqual([
      { path: 'nested/b.csv', sizeBytes: 5, type: 'csv' },
    ]);
    expect(scanDatasets(config, scanInput({ path: 'nested/b.csv' })).files).toEqual([
      { path: 'nested/b.csv', sizeBytes: 5, type: 'csv' },
    ]);
  });

  it.each([
    '../outside',
    '/absolute',
    'C:\\absolute',
    'C:relative',
    'bad\0root',
    '',
  ])('rejects unsafe root selector %j without leaking its value', (root) => {
    const error = thrownBy(() => scanDatasets(config, scanInput({ root })));
    expect(error).toBeInstanceOf(PathError);
    expect((error as PathError).code).toBe('PATH_INVALID');
    expect((error as Error).message).not.toContain(temporaryRoot);
  });

  it.each([
    '../outside',
    '/absolute',
    'C:\\absolute',
    'C:relative',
    'bad\0path',
    '',
  ])('rejects unsafe scan path %j without leaking its value', (scanPath) => {
    const error = thrownBy(() => scanDatasets(config, scanInput({ path: scanPath })));
    expect(error).toBeInstanceOf(PathError);
    expect((error as PathError).code).toBe('PATH_INVALID');
    expect((error as Error).message).not.toContain(temporaryRoot);
  });

  it.skipIf(process.platform === 'win32')('rejects file and directory symlink escapes', () => {
    const outsideRoot = path.join(temporaryRoot, 'outside');
    mkdirSync(outsideRoot);
    writeFileSync(path.join(outsideRoot, 'secret.jsonl'), 'secret');
    symlinkSync(path.join(outsideRoot, 'secret.jsonl'), path.join(datasetRoot, 'escape.jsonl'));
    symlinkSync(outsideRoot, path.join(datasetRoot, 'escape-directory'), 'dir');

    for (const scanPath of ['.', 'escape.jsonl', 'escape-directory']) {
      const error = thrownBy(() => scanDatasets(config, scanInput({ path: scanPath })));
      expect(error).toBeInstanceOf(PathError);
      expect((error as PathError).code).toBe('PATH_OUTSIDE_ROOT');
      expect((error as Error).message).not.toContain(temporaryRoot);
    }
  });

  it.skipIf(process.platform === 'win32')('allows internal symlinks but returns canonical relative paths once', () => {
    put('nested/data.jsonl', 'data');
    symlinkSync(path.join(datasetRoot, 'nested'), path.join(datasetRoot, 'alias'), 'dir');
    symlinkSync(path.join(datasetRoot, 'nested/data.jsonl'), path.join(datasetRoot, 'data-link.jsonl'));

    const result = scanDatasets(config, scanInput());
    expect(result.files).toEqual([{ path: 'nested/data.jsonl', sizeBytes: 4, type: 'jsonl' }]);
    expect(result.totalBytes).toBe(4);
    expect(result.truncated).toBe(false);
  });

  it('caps maxFiles and reports truncation only when another file exists', () => {
    put('c.jsonl', 'ccc');
    put('a.jsonl', 'a');
    put('b.jsonl', 'bb');

    const capped = scanDatasets(config, scanInput({ maxFiles: 2 }));
    expect(capped.files.map((file) => file.path)).toEqual(['a.jsonl', 'b.jsonl']);
    expect(capped.totalBytes).toBe(3);
    expect(capped.truncated).toBe(true);
    expect(scanDatasets(config, scanInput({ maxFiles: 3 })).truncated).toBe(false);
  });

  it('caps total scanned bytes at 10 GiB using a sparse file', () => {
    put('a.txt', 'a');
    put('z.jsonl', '');
    truncateSync(path.join(datasetRoot, 'z.jsonl'), MAX_TOTAL_BYTES + 1);

    const result = scanDatasets(config, scanInput());
    expect(result.files).toEqual([{ path: 'a.txt', sizeBytes: 1, type: 'txt' }]);
    expect(result.totalBytes).toBe(1);
    expect(result.truncated).toBe(true);
  });
});

describe('allocateDataset', () => {
  const files = [
    { path: 'sample-1.jsonl', sizeBytes: 1 },
    { path: 'sample-2.jsonl', sizeBytes: 2 },
    { path: 'sample-3.jsonl', sizeBytes: 3 },
    { path: 'sample-4.jsonl', sizeBytes: 4 },
    { path: 'sample-5.jsonl', sizeBytes: 5 },
    { path: 'sample-6.jsonl', sizeBytes: 6 },
    { path: 'sample-7.jsonl', sizeBytes: 8 },
  ];

  it('uses seeded hash ordering and largest-remainder ratio allocation deterministically', () => {
    const input = allocationInput({ files, ratios: [0.5, 0.3, 0.2], seed: 'stable-seed' });
    const result = allocateDataset(input);
    const reordered = allocateDataset(allocationInput({
      files: [...files].reverse(),
      ratios: [0.5, 0.3, 0.2],
      seed: 'stable-seed',
    }));
    const ordered = expectedHashOrder(files, 'stable-seed');

    expect(result).toEqual(reordered);
    expect(result.counts).toEqual({ train: 4, validation: 2, test: 1 });
    expect(result.splits).toEqual({
      train: ordered.slice(0, 4).map((file) => file.path),
      validation: ordered.slice(4, 6).map((file) => file.path),
      test: ordered.slice(6).map((file) => file.path),
    });
    expect(new Set(Object.values(result.splits).flat()).size).toBe(files.length);
    expect(result.tokenEstimate).toEqual({ exact: false, method: 'bytes_div_4', estimatedTokens: 8 });
  });

  it('breaks equal ratio remainders in train, validation, test order', () => {
    const result = allocateDataset(allocationInput({
      files: files.slice(0, 2),
      ratios: [0.5, 0.25, 0.25],
      seed: 'ties',
    }));

    expect(result.counts).toEqual({ train: 1, validation: 1, test: 0 });
    expect(result.splits.test).toEqual([]);
    expect(result.tokenEstimate.estimatedTokens).toBe(1);
  });

  it('selects the deterministic first sampleCount files for training', () => {
    const sampleFiles = [
      { path: 'a.csv', sizeBytes: 4 },
      { path: 'b.csv', sizeBytes: 1 },
      { path: 'c.csv', sizeBytes: 7 },
      { path: 'd.csv', sizeBytes: 2 },
      { path: 'e.csv', sizeBytes: 9 },
    ];
    const ordered = expectedHashOrder(sampleFiles, 'sample-seed');
    const selected = ordered.slice(0, 3);
    const result = allocateDataset(allocationInput({
      files: sampleFiles,
      sampleCount: 3,
      seed: 'sample-seed',
      tokenEstimateMethod: 'bytes_div_4',
    }));

    expect(result.splits).toEqual({
      train: selected.map((file) => file.path),
      validation: [],
      test: [],
    });
    expect(result.counts).toEqual({ train: 3, validation: 0, test: 0 });
    expect(result.tokenEstimate).toEqual({
      exact: false,
      method: 'bytes_div_4',
      estimatedTokens: Math.ceil(selected.reduce((total, file) => total + file.sizeBytes, 0) / 4),
    });
  });

  it('uses a stable default seed and rounds aggregate bytes up to tokens', () => {
    const input = allocationInput({ files: files.slice(0, 2), ratios: [0.999998, 0.000001, 0.000001] });
    expect(allocateDataset(input)).toEqual(allocateDataset(input));
    expect(allocateDataset(input).tokenEstimate).toEqual({
      exact: false,
      method: 'bytes_div_4',
      estimatedTokens: 1,
    });
  });

  it('rejects ambiguous allocation options through the shared schema', () => {
    expect(() => allocationInput({ files, ratios: [0.5, 0.3, 0.2], sampleCount: 2 })).toThrow();
    expect(() => allocationInput({ files, ratios: [0.5, 0.5, 0] })).toThrow();
    expect(() => allocationInput({ files, sampleCount: files.length + 1 })).toThrow();
  });
});
