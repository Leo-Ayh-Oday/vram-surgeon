import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { streamJobEvents } from '../../../backend/src/http/sse.js';
import type { Config } from '../../../backend/src/config.js';

const home = mkdtempSync(path.join(tmpdir(), 'vram-sse-audit-'));
mkdirSync(path.join(home, 'events'));
const jobId = '00000000-0000-4000-8000-000000000001';
const event = { sequence: 1, type: 'log', atUtc: new Date().toISOString(), requestId: 'sse-audit-0001', attemptNumber: 1, stream: 'stdout', message: 'x' };
writeFileSync(path.join(home, 'events', `${jobId}.jsonl`), `${JSON.stringify(event)}\n`);
const requestRaw = new EventEmitter() as EventEmitter & { id: string };
requestRaw.id = 'sse-audit-0001';
const responseRaw = new EventEmitter() as EventEmitter & { destroyed: boolean; writeHead: () => void; write: () => boolean; end: () => void };
responseRaw.destroyed = false;
responseRaw.writeHead = () => undefined;
responseRaw.write = () => false;
responseRaw.end = () => { responseRaw.destroyed = true; };
let resolveNext: ((value: undefined) => void) | undefined;
const bus = {
  subscribe: () => ({
    next: () => new Promise<undefined>((resolve) => { resolveNext = resolve; }),
    close: () => resolveNext?.(undefined),
  }),
  publish: () => undefined,
  closeAll: () => undefined,
};
const store = { load: () => ({ id: jobId, status: 'running' }) };
let settled = false;
const operation = streamJobEvents(
  { raw: requestRaw, id: requestRaw.id } as any,
  { raw: responseRaw, hijack: () => undefined } as any,
  { home } as Config,
  store as any,
  bus as any,
  jobId,
).finally(() => { settled = true; });
await new Promise((resolve) => setImmediate(resolve));
const waitingForDrain = !settled;
requestRaw.emit('close');
await new Promise((resolve) => setTimeout(resolve, 50));
const pendingAfterDisconnect = !settled;
responseRaw.emit('drain');
await operation;
const result = { name: 'sse-disconnect-while-backpressured', finding: 'D2-A03', waitingForDrain, pendingAfterDisconnect, settledAfterSyntheticDrain: settled, interpretation: 'close() ends the response but does not resolve the pending drain wait; absent a later drain event the handler remains suspended.' };
writeFileSync(path.join(import.meta.dirname, 'sse-backpressure-result.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result));
rmSync(home, { recursive: true, force: true });
if (!waitingForDrain || !pendingAfterDisconnect || !settled) process.exitCode = 1;
