import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, openSync, readFileSync, readSync, readdirSync, unlinkSync, writeSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import type { Config } from '../config.js';
import { ApiError } from '../http/errors.js';
import { safeText } from '../security/redaction.js';
import { ensureDirectoryWithinRoot } from '../security/paths.js';
import { atomicWriteSync, canonicalJson, fsyncDirectory } from '../storage/atomicWrite.js';
import { jobEventSchema, type EventBus, type JobEvent, type JobEventInput } from './events.js';
import type { JobStatus } from './stateMachine.js';

const HASH = /^[0-9a-f]{64}$/;
const segmentSchema = z.object({
  fileName: z.string().regex(/^[0-9a-f-]{36}\.[0-9]{6}\.jsonl$/),
  firstSequence: z.number().int().positive(),
  lastSequence: z.number().int().positive(),
  count: z.number().int().positive(),
  bytes: z.number().int().positive(),
  anchorHash: z.string().regex(HASH),
  lastEventHash: z.string().regex(HASH),
}).strict();
const eventStateSchema = z.object({
  schemaVersion: z.literal('vram-event-store/1'),
  jobId: z.string().uuid(),
  nextSegmentId: z.number().int().positive(),
  firstSequence: z.number().int().nonnegative(),
  lastSequence: z.number().int().nonnegative(),
  anchorHash: z.string().regex(HASH),
  lastEventHash: z.string().regex(HASH),
  retainedEvents: z.number().int().nonnegative(),
  retainedBytes: z.number().int().nonnegative(),
  eventsWritten: z.number().int().nonnegative(),
  bytesWritten: z.number().int().nonnegative(),
  droppedEvents: z.number().int().nonnegative(),
  segments: z.array(segmentSchema).max(100_000),
  garbage: z.array(z.string()).max(100_000),
}).strict();

interface SegmentState extends z.infer<typeof segmentSchema> {}
interface EventState extends z.infer<typeof eventStateSchema> {}
interface PendingEvent { event: JobEvent; line: string; eventHash: string; }

export interface ReplayPage {
  events: JobEvent[];
  omittedThroughSequence: number;
  lastSequence: number;
}

function corrupt(): ApiError {
  return new ApiError(500, 'STORAGE_CORRUPT', 'Event storage is corrupt; service fails closed.');
}

function eventHash(previous: string, line: string): string {
  return createHash('sha256').update(`${previous}\n${line}`, 'utf8').digest('hex');
}

function genesis(jobId: string): EventState {
  return {
    schemaVersion: 'vram-event-store/1', jobId, nextSegmentId: 1,
    firstSequence: 0, lastSequence: 0, anchorHash: '0'.repeat(64), lastEventHash: '0'.repeat(64),
    retainedEvents: 0, retainedBytes: 0, eventsWritten: 0, bytesWritten: 0, droppedEvents: 0,
    segments: [], garbage: [],
  };
}

function truncateUtf8(value: string, maximumBytes: number): string {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length <= maximumBytes) return value;
  let end = maximumBytes;
  while (end > 0) {
    const candidate = bytes.subarray(0, end).toString('utf8');
    if (!candidate.includes('\uFFFD') || Buffer.byteLength(candidate, 'utf8') <= maximumBytes) return candidate;
    end -= 1;
  }
  return '';
}

function sseBytes(event: JobEvent): number {
  return Buffer.byteLength(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\nevent: ${event.type}\n\n`, 'utf8');
}

export class EventStore {
  private readonly states = new Map<string, EventState>();
  private readonly validated = new Set<string>();
  private readonly pending = new Map<string, PendingEvent[]>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly config: Config, private readonly bus: EventBus) {}

  async initialize(): Promise<void> {
    const directory = this.directory();
    let files: string[];
    try { files = readdirSync(directory); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw corrupt();
    }
    const allowed = new Set<string>();
    for (const fileName of files) {
      if (!fileName.endsWith('.meta.json')) continue;
      const jobId = fileName.slice(0, -'.meta.json'.length);
      if (!z.string().uuid().safeParse(jobId).success) throw corrupt();
      const state = this.loadState(jobId);
      await this.ensureValidated(jobId, state);
      allowed.add(fileName);
      for (const segment of state.segments) allowed.add(segment.fileName);
      for (const garbage of state.garbage) allowed.add(garbage);
    }
    for (const fileName of files) {
      if (fileName.endsWith('.jsonl') && !allowed.has(fileName)) throw corrupt();
    }
  }

  appendDurable(jobId: string, input: JobEventInput): JobEvent {
    this.flush(jobId);
    const event = this.prepare(jobId, input);
    const queue = this.pending.get(jobId) ?? [];
    queue.push({ event, line: `${canonicalJson(event)}\n`, eventHash: this.hashPending(jobId, queue, event) });
    this.pending.set(jobId, queue);
    this.flush(jobId);
    return event;
  }

  appendLog(jobId: string, input: JobEventInput): JobEvent {
    const event = this.prepare(jobId, input);
    const queue = this.pending.get(jobId) ?? [];
    const item = { event, line: `${canonicalJson(event)}\n`, eventHash: this.hashPending(jobId, queue, event) };
    queue.push(item);
    this.pending.set(jobId, queue);
    if (queue.length >= this.config.eventBatchMaxEvents) this.flush(jobId);
    else if (!this.timers.has(jobId)) {
      const timer = setTimeout(() => { this.timers.delete(jobId); this.flush(jobId); }, this.config.eventBatchDelayMs);
      timer.unref();
      this.timers.set(jobId, timer);
    }
    return event;
  }

  transition(jobId: string, requestId: string, status: JobStatus, attemptNumber?: number, reasonCode?: string): JobEvent {
    return this.appendDurable(jobId, {
      type: 'transition', atUtc: new Date().toISOString(), requestId, status, attemptNumber, reasonCode,
      message: `Job status changed to ${status}.`,
    });
  }

  flush(jobId: string): void {
    const timer = this.timers.get(jobId);
    if (timer !== undefined) { clearTimeout(timer); this.timers.delete(jobId); }
    const queue = this.pending.get(jobId);
    if (queue === undefined || queue.length === 0) return;
    this.pending.delete(jobId);
    const current = this.loadState(jobId);
    const next = structuredClone(current);
    this.cleanupGarbage(next);
    let previousHash = current.lastEventHash;
    const descriptors = new Map<string, number>();
    const newSegments: string[] = [];
    try {
      for (const item of queue) {
        const lineBytes = Buffer.byteLength(item.line, 'utf8');
        let active = next.segments.at(-1);
        if (active === undefined || active.count >= this.config.eventSegmentMaxEvents || active.bytes + lineBytes > this.config.eventSegmentMaxBytes) {
          const fileName = `${jobId}.${String(next.nextSegmentId).padStart(6, '0')}.jsonl`;
          next.nextSegmentId += 1;
          active = {
            fileName, firstSequence: item.event.sequence, lastSequence: item.event.sequence,
            count: 0, bytes: 0, anchorHash: previousHash, lastEventHash: previousHash,
          };
          next.segments.push(active);
          newSegments.push(fileName);
        }
        let descriptor = descriptors.get(active.fileName);
        if (descriptor === undefined) {
          const filePath = this.segmentPath(active.fileName);
          const existing = lstatSync(filePath, { throwIfNoEntry: false });
          if (active.count === 0 && existing === undefined) descriptor = openSync(filePath, 'wx', 0o600);
          else {
            if (existing === undefined || !existing.isFile() || existing.isSymbolicLink() || existing.size !== active.bytes) throw corrupt();
            descriptor = openSync(filePath, 'a', 0o600);
          }
          descriptors.set(active.fileName, descriptor);
        }
        writeAll(descriptor, Buffer.from(item.line, 'utf8'));
        active.count += 1;
        active.bytes += lineBytes;
        active.lastSequence = item.event.sequence;
        active.lastEventHash = item.eventHash;
        previousHash = item.eventHash;
      }
      for (const descriptor of descriptors.values()) fsyncSync(descriptor);
    } finally {
      for (const descriptor of descriptors.values()) closeSync(descriptor);
    }
    if (newSegments.length > 0) fsyncDirectory(this.directory());
    next.lastSequence = queue.at(-1)?.event.sequence ?? current.lastSequence;
    next.lastEventHash = previousHash;
    next.eventsWritten += queue.length;
    next.bytesWritten += queue.reduce((total, item) => total + Buffer.byteLength(item.line, 'utf8'), 0);
    next.retainedEvents = next.segments.reduce((total, segment) => total + segment.count, 0);
    next.retainedBytes = next.segments.reduce((total, segment) => total + segment.bytes, 0);
    while (next.segments.length > 1 && (next.retainedEvents > this.config.eventMaxEvents || next.retainedBytes > this.config.eventMaxBytes)) {
      const removed = next.segments.shift();
      if (removed === undefined) break;
      next.garbage.push(removed.fileName);
      next.droppedEvents += removed.count;
      next.retainedEvents -= removed.count;
      next.retainedBytes -= removed.bytes;
    }
    if (next.retainedEvents > this.config.eventMaxEvents || next.retainedBytes > this.config.eventMaxBytes) throw corrupt();
    const first = next.segments[0];
    next.firstSequence = first?.firstSequence ?? next.lastSequence + 1;
    next.anchorHash = first?.anchorHash ?? next.lastEventHash;
    this.saveState(next);
    this.cleanupGarbage(next);
    this.states.set(jobId, next);
    for (const item of queue) this.bus.publish(jobId, item.event);
  }

  flushAll(): void {
    for (const jobId of this.pending.keys()) this.flush(jobId);
  }

  close(): void {
    this.flushAll();
  }

  async readReplayPage(jobId: string, afterSequence: number, maximumBytes: number): Promise<ReplayPage> {
    this.flush(jobId);
    const state = await this.ensureValidated(jobId);
    if (afterSequence > state.lastSequence) throw new ApiError(400, 'EVENT_CURSOR_INVALID', 'The SSE event cursor is invalid.');
    const events: JobEvent[] = [];
    let bytes = 0;
    let firstSelected: number | undefined;
    let stopped = false;
    for (let index = state.segments.length - 1; index >= 0; index -= 1) {
      const segment = state.segments[index];
      if (segment === undefined || segment.lastSequence <= afterSequence) continue;
      const candidates: JobEvent[] = [];
      for await (const item of this.iterateSegment(segment)) {
        if (item.event.sequence > afterSequence) candidates.push(item.event);
      }
      const segmentEvents: JobEvent[] = [];
      for (let index = candidates.length - 1; index >= 0; index -= 1) {
        const event = candidates[index];
        if (event === undefined) continue;
        const size = sseBytes(event);
        if (bytes + size > maximumBytes) { stopped = true; break; }
        bytes += size;
        firstSelected ??= event.sequence;
        segmentEvents.push(event);
      }
      segmentEvents.reverse();
      events.unshift(...segmentEvents);
      if (stopped) break;
    }
    const omittedThroughSequence = firstSelected === undefined
      ? Math.max(afterSequence, state.firstSequence > 0 ? state.firstSequence - 1 : 0)
      : Math.max(afterSequence, state.firstSequence > 0 ? state.firstSequence - 1 : 0, firstSelected - 1);
    return { events, omittedThroughSequence, lastSequence: state.lastSequence };
  }

  async hasTransition(jobId: string, predicate: (event: JobEvent) => boolean): Promise<boolean> {
    const state = await this.ensureValidated(jobId);
    for (const segment of state.segments) {
      for await (const item of this.iterateSegment(segment)) {
        if (item.event.type === 'transition' && predicate(item.event)) return true;
      }
    }
    return false;
  }

  state(jobId: string): EventState {
    this.assertConsistent(jobId);
    return structuredClone(this.loadState(jobId, true));
  }

  assertConsistent(jobId: string): void {
    const state = this.loadState(jobId, true);
    const count = state.segments.reduce((total, segment) => total + segment.count, 0);
    const bytes = state.segments.reduce((total, segment) => total + segment.bytes, 0);
    if (count !== state.retainedEvents || bytes !== state.retainedBytes) throw corrupt();
    if (state.segments.length === 0) {
      if (state.lastSequence !== 0 || state.firstSequence !== 0 || state.retainedEvents !== 0 || state.retainedBytes !== 0) throw corrupt();
      return;
    }
    const first = state.segments[0];
    const last = state.segments.at(-1);
    if ((first?.firstSequence ?? state.lastSequence + 1) !== state.firstSequence || (last?.lastSequence ?? 0) !== state.lastSequence) throw corrupt();
    for (const segment of state.segments) {
      const stats = lstatSync(this.segmentPath(segment.fileName), { throwIfNoEntry: false });
      if (stats === undefined || !stats.isFile() || stats.isSymbolicLink() || stats.size !== segment.bytes) throw corrupt();
    }
  }

  private prepare(jobId: string, input: JobEventInput): JobEvent {
    const state = this.loadState(jobId);
    const queue = this.pending.get(jobId) ?? [];
    const maximumMessageBytes = Math.max(256, Math.min(65_536, Math.floor(this.config.sseReplayMaxBytes / 4)));
    const message = truncateUtf8(safeText(input.message, 65_536), maximumMessageBytes);
    const parsed = jobEventSchema.parse({
      ...input, sequence: state.lastSequence + queue.length + 1,
      requestId: safeText(input.requestId, 200) || 'unknown', message,
    });
    return parsed;
  }

  private hashPending(jobId: string, queue: PendingEvent[], event: JobEvent): string {
    const previous = queue.at(-1)?.eventHash ?? this.loadState(jobId).lastEventHash;
    return eventHash(previous, `${canonicalJson(event)}\n`);
  }

  private directory(): string {
    return ensureDirectoryWithinRoot(this.config.home, ['events']);
  }

  private metaPath(jobId: string): string {
    return path.join(this.directory(), `${jobId}.meta.json`);
  }

  private segmentPath(fileName: string): string {
    return path.join(this.directory(), fileName);
  }

  private loadState(jobId: string, force = false): EventState {
    const cached = this.states.get(jobId);
    if (!force && cached !== undefined) return cached;
    if (!z.string().uuid().safeParse(jobId).success) throw corrupt();
    let content: string;
    try { content = readFileSync(this.metaPath(jobId), 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw corrupt();
      const legacy = path.join(this.directory(), `${jobId}.jsonl`);
      if (lstatSync(legacy, { throwIfNoEntry: false }) !== undefined) throw corrupt();
      const state = genesis(jobId);
      this.states.set(jobId, state);
      return state;
    }
    try {
      const state = eventStateSchema.parse(JSON.parse(content) as unknown);
      if (state.jobId !== jobId) throw corrupt();
      this.states.set(jobId, state);
      return state;
    } catch { throw corrupt(); }
  }

  private saveState(state: EventState): void {
    atomicWriteSync(this.metaPath(state.jobId), `${canonicalJson(state)}\n`);
  }

  private cleanupGarbage(state: EventState): void {
    if (state.garbage.length === 0) return;
    for (const fileName of state.garbage) {
      const filePath = this.segmentPath(fileName);
      const stats = lstatSync(filePath, { throwIfNoEntry: false });
      if (stats !== undefined && (!stats.isFile() || stats.isSymbolicLink())) throw corrupt();
      try { unlinkSync(filePath); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    fsyncDirectory(this.directory());
    state.garbage = [];
    this.saveState(state);
  }

  private async ensureValidated(jobId: string, supplied?: EventState): Promise<EventState> {
    if (this.validated.has(jobId)) return supplied ?? this.loadState(jobId);
    const state = supplied ?? this.loadState(jobId);
    if (state.segments.length === 0) {
      if (state.lastSequence !== 0 || state.firstSequence !== 0 || state.retainedEvents !== 0 || state.retainedBytes !== 0) throw corrupt();
      this.cleanupGarbage(state);
      this.states.set(jobId, state);
      this.validated.add(jobId);
      return state;
    }
    let previousHash = state.anchorHash;
    let expectedSequence = state.firstSequence;
    let count = 0;
    let bytes = 0;
    for (const segment of state.segments) {
      if (segment.firstSequence !== expectedSequence) throw corrupt();
      let segmentPrevious = previousHash;
      let segmentCount = 0;
      let segmentBytes = 0;
      for await (const item of this.iterateSegment(segment)) {
        if (item.event.sequence !== expectedSequence) throw corrupt();
        segmentPrevious = eventHash(segmentPrevious, `${item.line}\n`);
        expectedSequence += 1;
        segmentCount += 1;
        segmentBytes += item.lineBytes;
        count += 1;
        bytes += item.lineBytes;
      }
      if (segmentCount !== segment.count || segmentBytes !== segment.bytes || segment.lastEventHash !== segmentPrevious || segment.lastSequence !== expectedSequence - 1) throw corrupt();
      previousHash = segmentPrevious;
    }
    if (count !== state.retainedEvents || bytes !== state.retainedBytes || expectedSequence !== state.lastSequence + 1 || previousHash !== state.lastEventHash) throw corrupt();
    this.cleanupGarbage(state);
    this.states.set(jobId, state);
    this.validated.add(jobId);
    return state;
  }

  private async *iterateSegment(segment: SegmentState): AsyncGenerator<{ event: JobEvent; line: string; lineBytes: number }> {
    const filePath = this.segmentPath(segment.fileName);
    const stats = lstatSync(filePath, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile() || stats.isSymbolicLink() || stats.size !== segment.bytes) throw corrupt();
    const descriptor = openSync(filePath, 'r');
    try {
      const last = Buffer.alloc(1);
      const read = readSync(descriptor, last, 0, 1, stats.size - 1);
      if (read !== 1 || last.toString('utf8') !== '\n') throw corrupt();
    } finally { closeSync(descriptor); }
    const stream = createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        if (line.length === 0) throw corrupt();
        let event: JobEvent;
        try { event = jobEventSchema.parse(JSON.parse(line) as unknown); }
        catch { throw corrupt(); }
        yield { event, line, lineBytes: Buffer.byteLength(`${line}\n`, 'utf8') };
      }
    } finally {
      lines.close();
      stream.destroy();
    }
  }
}

function writeAll(descriptor: number, content: Buffer): void {
  let offset = 0;
  while (offset < content.length) {
    const count = writeSync(descriptor, content, offset, content.length - offset);
    if (count === 0) throw new Error('LOG_WRITE_FAILED');
    offset += count;
  }
}
