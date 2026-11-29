import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fsyncDirectory } from '../storage/atomicWrite.js';

export class PathError extends Error {
  constructor(public readonly code: 'PATH_INVALID' | 'PATH_OUTSIDE_ROOT' | 'PATH_NOT_FOUND' | 'PATH_TOO_LARGE') {
    super(code);
  }
}

function rejectUnsafe(input: string): void {
  if (input.trim() === '' || input.includes('\0') || input.length > 4096) throw new PathError('PATH_INVALID');
  const portable = input.replaceAll('\\', '/');
  if (portable.split('/').some((segment) => segment === '..') || path.posix.isAbsolute(portable) || path.win32.isAbsolute(input)) {
    throw new PathError('PATH_INVALID');
  }
}

export function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
}

export function resolveWithinRoot(rootInput: string, userPath: string, allowRoot = false): { root: string; absolute: string; relative: string } {
  rejectUnsafe(userPath);
  const root = realpathSync(rootInput);
  const absolute = path.resolve(root, userPath);
  if (!isWithin(root, absolute) && !(allowRoot && absolute === root)) throw new PathError('PATH_OUTSIDE_ROOT');
  let resolved: string;
  try {
    resolved = realpathSync(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new PathError('PATH_NOT_FOUND');
    throw new PathError('PATH_INVALID');
  }
  if (!isWithin(root, resolved) && !(allowRoot && resolved === root)) throw new PathError('PATH_OUTSIDE_ROOT');
  return { root, absolute: resolved, relative: path.relative(root, resolved) };
}

export function findDatasetRoot(roots: readonly string[], userPath: string): ReturnType<typeof resolveWithinRoot> {
  rejectUnsafe(userPath);
  for (const root of roots) {
    try {
      return resolveWithinRoot(root, userPath, true);
    } catch (error) {
      if (!(error instanceof PathError) || error.code !== 'PATH_NOT_FOUND') throw error;
    }
  }
  throw new PathError('PATH_NOT_FOUND');
}

export function ensureDirectoryWithinRoot(rootInput: string, segments: readonly string[]): string {
  const root = realpathSync(rootInput);
  let current = root;
  for (const segment of segments) {
    rejectUnsafe(segment);
    if (segment === '.' || segment.includes('/') || segment.includes('\\')) throw new PathError('PATH_INVALID');
    const candidate = path.join(current, segment);
    try {
      const stats = lstatSync(candidate);
      if (stats.isSymbolicLink() || !stats.isDirectory()) throw new PathError('PATH_OUTSIDE_ROOT');
      current = realpathSync(candidate);
    } catch (error) {
      if (error instanceof PathError) throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new PathError('PATH_INVALID');
      mkdirSync(candidate, { mode: 0o700 });
      fsyncDirectory(current);
      current = realpathSync(candidate);
    }
    if (!isWithin(root, current)) throw new PathError('PATH_OUTSIDE_ROOT');
  }
  return current;
}

export function canonicalizeNearestExisting(value: string): string {
  let current = path.resolve(value);
  while (!lstatSync(current, { throwIfNoEntry: false })) {
    if (current === path.dirname(current)) throw new PathError('PATH_NOT_FOUND');
    current = path.dirname(current);
  }
  return realpathSync(current);
}

export function safeRelativePath(root: string, absolute: string): string {
  const relative = path.relative(root, absolute);
  return relative.split(path.sep).join('/');
}
