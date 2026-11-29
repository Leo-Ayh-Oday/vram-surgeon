import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import type { Stats } from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { coreMetadata } from '../adapters/core.js';
import type { Config } from '../config.js';
import { datasetAllocateSchema, datasetScanSchema } from '../schemas.js';
import { PathError, resolveWithinRoot, safeRelativePath } from '../security/paths.js';

const MAX_TOTAL_BYTES = 10 * 1024 ** 3;

type DatasetFileType = 'jsonl' | 'json' | 'csv' | 'tsv' | 'parquet' | 'arrow' | 'txt' | 'unknown';
type DatasetSplit = 'train' | 'validation' | 'test';

interface DatasetFile {
  path: string;
  sizeBytes: number;
  type: DatasetFileType;
}

interface PendingDirectory {
  absolute: string;
  relative: string;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function classifyFile(filePath: string): DatasetFileType {
  const extension = path.extname(filePath).toLowerCase();
  switch (extension) {
    case '.jsonl':
    case '.ndjson':
      return 'jsonl';
    case '.json':
      return 'json';
    case '.csv':
      return 'csv';
    case '.tsv':
      return 'tsv';
    case '.parquet':
      return 'parquet';
    case '.arrow':
    case '.feather':
      return 'arrow';
    case '.txt':
      return 'txt';
    default:
      return 'unknown';
  }
}

function normalizeRelativeInput(value: string): string {
  if (value.trim() === '' || value.includes('\0')) throw new PathError('PATH_INVALID');
  const portable = value.replaceAll('\\', '/');
  if (
    portable.split('/').includes('..')
    || path.posix.isAbsolute(portable)
    || path.win32.parse(portable).root !== ''
  ) {
    throw new PathError('PATH_INVALID');
  }
  return path.posix.normalize(portable);
}

function rootLabel(configuredRoot: string, home: string, index: number): string {
  const relative = safeRelativePath(home, configuredRoot).replaceAll('\\', '/');
  if (
    relative !== ''
    && relative !== '.'
    && !path.posix.isAbsolute(relative)
    && path.win32.parse(relative).root === ''
    && !relative.split('/').includes('..')
    && !relative.includes('\0')
  ) {
    return path.posix.normalize(relative);
  }
  return `dataset-${index + 1}`;
}

function selectRoot(config: Config, selector: string | undefined): { absolute: string; label: string } {
  if (config.datasetRoots.length === 0) throw new PathError('PATH_NOT_FOUND');
  const requested = selector === undefined ? undefined : normalizeRelativeInput(selector);
  const roots = config.datasetRoots.map((configuredRoot, index) => ({
    configuredRoot,
    label: rootLabel(configuredRoot, config.home, index),
    numericLabel: `dataset-${index + 1}`,
  }));
  const selected = requested === undefined
    ? roots.filter((_, index) => index === 0)
    : roots.filter(({ configuredRoot, label, numericLabel }) => (
      label === requested
      || numericLabel === requested
      || path.posix.basename(label) === requested
      || path.basename(configuredRoot).replaceAll('\\', '/') === requested
    ));

  if (selected.length !== 1) throw new PathError('PATH_INVALID');
  const root = selected[0];
  if (root === undefined) throw new PathError('PATH_NOT_FOUND');
  try {
    return { absolute: resolveWithinRoot(root.configuredRoot, '.', true).root, label: root.label };
  } catch (error) {
    if (error instanceof PathError) throw error;
    throw new PathError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'PATH_NOT_FOUND' : 'PATH_INVALID');
  }
}

function readStats(absolute: string): Stats {
  try {
    return statSync(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new PathError('PATH_NOT_FOUND');
    throw new PathError('PATH_INVALID');
  }
}

function readDirectory(absolute: string): string[] {
  try {
    return readdirSync(absolute).sort(compareText);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new PathError('PATH_NOT_FOUND');
    throw new PathError('PATH_INVALID');
  }
}

export function scanDatasets(config: Config, input: z.infer<typeof datasetScanSchema>) {
  const request = datasetScanSchema.parse(input);
  const selected = selectRoot(config, request.root);
  const requestedPath = normalizeRelativeInput(request.path ?? '.');
  const start = resolveWithinRoot(selected.absolute, requestedPath, true);
  const startStats = readStats(start.absolute);
  const files: DatasetFile[] = [];
  const seenFiles = new Set<string>();
  let totalBytes = 0;
  let truncated = false;

  const addFile = (relative: string, sizeBytes: number): void => {
    if (seenFiles.has(relative)) return;
    seenFiles.add(relative);
    if (files.length >= request.maxFiles || totalBytes + sizeBytes > MAX_TOTAL_BYTES) {
      truncated = true;
      return;
    }
    files.push({ path: relative, sizeBytes, type: classifyFile(relative) });
    totalBytes += sizeBytes;
  };

  if (startStats.isFile()) {
    addFile(safeRelativePath(selected.absolute, start.absolute), startStats.size);
  } else if (startStats.isDirectory()) {
    const pending: PendingDirectory[] = [{
      absolute: start.absolute,
      relative: safeRelativePath(selected.absolute, start.absolute),
    }];
    const visited = new Set<string>();

    while (pending.length > 0 && !truncated) {
      const directory = pending.pop();
      if (directory === undefined || visited.has(directory.absolute)) continue;
      visited.add(directory.absolute);

      const childDirectories: PendingDirectory[] = [];
      for (const name of readDirectory(directory.absolute)) {
        const candidateRelative = directory.relative === ''
          ? name
          : `${directory.relative}/${name}`;
        const resolved = resolveWithinRoot(selected.absolute, candidateRelative);
        const stats = readStats(resolved.absolute);
        const relative = safeRelativePath(selected.absolute, resolved.absolute);

        if (stats.isDirectory()) {
          if (request.recursive) childDirectories.push({ absolute: resolved.absolute, relative });
        } else if (stats.isFile()) {
          addFile(relative, stats.size);
          if (truncated) break;
        }
      }
      pending.push(...childDirectories.reverse());
    }
  }

  files.sort((left, right) => compareText(left.path, right.path));
  return {
    root: selected.label,
    files,
    totalBytes,
    truncated,
    coreMetadata: structuredClone(coreMetadata),
  };
}

interface AllocationFile {
  path: string;
  sizeBytes: number;
  hash: string;
}

function hashOrderedFiles(files: z.infer<typeof datasetAllocateSchema>['files'], seed: string): AllocationFile[] {
  return files.map((file) => ({
    path: file.path,
    sizeBytes: file.sizeBytes,
    hash: createHash('sha256').update(seed).update(file.path).digest('hex'),
  })).sort((left, right) => compareText(left.hash, right.hash) || compareText(left.path, right.path) || left.sizeBytes - right.sizeBytes);
}

function ratioAllocation(fileCount: number, ratios: readonly [number, number, number]): [number, number, number] {
  const exact = ratios.map((ratio) => fileCount * ratio) as [number, number, number];
  const allocation = exact.map(Math.floor) as [number, number, number];
  const remaining = fileCount - allocation[0] - allocation[1] - allocation[2];
  const remainderOrder = [0, 1, 2].sort((left, right) => {
    const fractionDifference = (exact[right] - allocation[right]) - (exact[left] - allocation[left]);
    return fractionDifference || left - right;
  });
  for (let index = 0; index < remaining; index += 1) {
    const split = remainderOrder[index];
    if (split !== undefined) allocation[split] += 1;
  }
  return allocation;
}

function tokenEstimate(files: readonly AllocationFile[]): { exact: false; method: 'bytes_div_4'; estimatedTokens: number } {
  const bytes = files.reduce((total, file) => total + BigInt(file.sizeBytes), 0n);
  const tokens = (bytes + 3n) / 4n;
  if (tokens > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('DATASET_TOO_LARGE');
  return { exact: false, method: 'bytes_div_4', estimatedTokens: Number(tokens) };
}

export function allocateDataset(input: z.infer<typeof datasetAllocateSchema>) {
  const request = datasetAllocateSchema.parse(input);
  const ordered = hashOrderedFiles(request.files, request.seed ?? '');
  const splits: Record<DatasetSplit, string[]> = { train: [], validation: [], test: [] };
  const assigned: Record<DatasetSplit, AllocationFile[]> = { train: [], validation: [], test: [] };
  const splitNames: readonly DatasetSplit[] = ['train', 'validation', 'test'];

  let allocation: readonly number[];
  if (request.ratios !== undefined) {
    allocation = ratioAllocation(ordered.length, request.ratios);
  } else {
    if (request.sampleCount === undefined) throw new Error('DATASET_ALLOCATION_INVALID');
    allocation = [request.sampleCount, 0, 0];
  }

  let offset = 0;
  for (let index = 0; index < splitNames.length; index += 1) {
    const name = splitNames[index];
    const count = allocation[index];
    if (name === undefined || count === undefined) throw new Error('DATASET_ALLOCATION_INVALID');
    const selected = ordered.slice(offset, offset + count);
    assigned[name] = selected;
    splits[name] = selected.map((file) => file.path);
    offset += count;
  }

  return {
    splits,
    counts: {
      train: assigned.train.length,
      validation: assigned.validation.length,
      test: assigned.test.length,
    },
    tokenEstimate: tokenEstimate([...assigned.train, ...assigned.validation, ...assigned.test]),
  };
}
