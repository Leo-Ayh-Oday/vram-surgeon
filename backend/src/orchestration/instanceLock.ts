import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { ApiError } from '../http/errors.js';
import { atomicWriteSync, fsyncDirectory } from '../storage/atomicWrite.js';

const ownerSchema = z.object({
  schemaVersion: z.literal('vram-service-lock/1'),
  instanceId: z.string().uuid(),
  pid: z.number().int().positive(),
  createdAtUtc: z.string().datetime({ offset: true }),
  hostname: z.string().min(1).max(200),
  bootId: z.string().optional(),
}).strict();

type LockOwner = z.infer<typeof ownerSchema>;

export interface HomeLock {
  instanceId: string;
  release: () => void;
}

function corrupt(): ApiError {
  return new ApiError(500, 'STORAGE_CORRUPT', 'The service lock is corrupt; service fails closed.');
}

function locked(): ApiError {
  return new ApiError(409, 'HOME_LOCKED', 'Another service instance owns this runtime home.');
}

function bootId(): string | undefined {
  if (process.platform !== 'linux') return undefined;
  try { return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); }
  catch { return undefined; }
}

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

function readOwner(filePath: string): LockOwner {
  const stats = lstatSync(filePath, { throwIfNoEntry: false });
  if (stats === undefined || !stats.isFile() || stats.isSymbolicLink()) throw corrupt();
  try { return ownerSchema.parse(JSON.parse(readFileSync(filePath, 'utf8')) as unknown); }
  catch { throw corrupt(); }
}

function ownerIsAlive(owner: LockOwner): boolean {
  if (owner.hostname !== hostname()) return true;
  if (owner.bootId !== undefined && bootId() !== owner.bootId) return false;
  return processAlive(owner.pid);
}

export function acquireHomeLock(home: string): HomeLock {
  const filePath = path.join(home, 'service.lock');
  const instanceId = randomUUID();
  const currentBootId = bootId();
  const owner: LockOwner = {
    schemaVersion: 'vram-service-lock/1', instanceId, pid: process.pid,
    createdAtUtc: new Date().toISOString(), hostname: hostname(), ...(currentBootId === undefined ? {} : { bootId: currentBootId }),
  };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    let descriptor: number | undefined;
    try {
      descriptor = openSync(filePath, 'wx', 0o600);
      writeFileSync(descriptor, `${JSON.stringify(owner)}\n`, 'utf8');
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      fsyncDirectory(home);
      atomicWriteSync(path.join(home, 'instance.json'), `${JSON.stringify({ ...owner, updatedAtUtc: new Date().toISOString() })}\n`);
      return {
        instanceId,
        release: () => {
          let current: LockOwner;
          try { current = readOwner(filePath); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
            throw error;
          }
          if (current.instanceId !== instanceId) throw locked();
          unlinkSync(filePath);
          fsyncDirectory(home);
        },
      };
    } catch (error) {
      if (descriptor !== undefined) closeSync(descriptor);
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const existing = readOwner(filePath);
      if (ownerIsAlive(existing)) throw locked();
      const stalePath = path.join(home, `.service.lock.stale.${randomUUID()}`);
      renameSync(filePath, stalePath);
      fsyncDirectory(home);
      try { unlinkSync(stalePath); fsyncDirectory(home); } catch { /* stale quarantine may already be absent */ }
    }
  }
  throw locked();
}
