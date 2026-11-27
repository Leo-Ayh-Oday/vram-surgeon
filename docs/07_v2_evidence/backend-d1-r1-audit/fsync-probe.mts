import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(tmpdir(), 'vram-fsync-esm-'));
const target = path.join(root, 'snapshot.json');
const descriptors = new Map<number, string>();
const syncedPaths: string[] = [];
const originalOpen = fs.openSync;
const originalFsync = fs.fsyncSync;
const mutableFs = fs as unknown as { openSync: typeof fs.openSync; fsyncSync: typeof fs.fsyncSync };
mutableFs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
  const descriptor = originalOpen(...args);
  descriptors.set(descriptor, String(args[0]));
  return descriptor;
}) as typeof fs.openSync;
mutableFs.fsyncSync = ((descriptor: number) => {
  const filePath = descriptors.get(descriptor);
  if (filePath !== undefined) syncedPaths.push(filePath);
  originalFsync(descriptor);
}) as typeof fs.fsyncSync;
syncBuiltinESMExports();
try {
  const { atomicWriteSync } = await import('../../../backend/src/storage/atomicWrite.js');
  atomicWriteSync(target, '{"version":1}');
  const temporaryFsync = syncedPaths.some((filePath) => path.dirname(filePath) === root && path.basename(filePath).startsWith('.snapshot.json.') && path.basename(filePath).endsWith('.tmp'));
  process.stdout.write(`${JSON.stringify({ target, root, temporaryFsync, directoryFsync: syncedPaths.includes(root), syncedPaths }, null, 2)}\n`);
  if (!temporaryFsync || !syncedPaths.includes(root)) process.exitCode = 1;
} finally {
  mutableFs.openSync = originalOpen;
  mutableFs.fsyncSync = originalFsync;
  syncBuiltinESMExports();
  rmSync(root, { recursive: true, force: true });
}
