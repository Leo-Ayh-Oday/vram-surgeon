import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { ApiError } from '../http/errors.js';
import type { EventBus, JobEvent } from '../orchestration/events.js';
import { EventStore } from '../orchestration/eventStore.js';
import type { JobStore } from '../orchestration/jobStore.js';

export class SseRegistry {
  private active = 0;
  private readonly closers = new Set<() => void>();

  constructor(private readonly maximum: number) {}

  acquire(): void {
    if (this.active >= this.maximum) throw new ApiError(503, 'SSE_CONNECTION_LIMIT', 'The SSE connection limit has been reached.');
    this.active += 1;
  }

  track(close: () => void): () => void {
    this.closers.add(close);
    return () => { this.closers.delete(close); };
  }

  closeAll(): void {
    for (const close of [...this.closers]) close();
  }

  release(): void {
    if (this.active > 0) this.active -= 1;
  }
}

interface StreamResources {
  eventStore: EventStore;
  registry: SseRegistry;
}

function cursor(request: FastifyRequest): number {
  const value = request.headers['last-event-id'];
  if (value === undefined) return 0;
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) throw new ApiError(400, 'EVENT_CURSOR_INVALID', 'The SSE event cursor is invalid.');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new ApiError(400, 'EVENT_CURSOR_INVALID', 'The SSE event cursor is invalid.');
  return parsed;
}

export async function streamJobEvents(
  request: FastifyRequest,
  reply: FastifyReply,
  config: Config,
  store: JobStore,
  bus: EventBus,
  jobId: string,
  resources?: StreamResources,
): Promise<void> {
  const eventStore = resources?.eventStore ?? new EventStore(config, bus);
  const registry = resources?.registry ?? new SseRegistry(config.sseMaxConnections);
  registry.acquire();
  let subscription: ReturnType<EventBus['subscribe']> | undefined;
  let heartbeat: NodeJS.Timeout | undefined;
  let closed = false;
  let hijacked = false;
  const disconnectWaiters = new Set<() => void>();
  const close = (): void => {
    if (closed) return;
    closed = true;
    if (heartbeat !== undefined) clearInterval(heartbeat);
    subscription?.close();
    for (const finish of disconnectWaiters) finish();
    disconnectWaiters.clear();
    if (hijacked && !reply.raw.destroyed) reply.raw.end();
  };
  const onClose = (): void => close();
  const onError = (): void => close();
  const untrack = registry.track(close);
  request.raw.once('close', onClose);
  request.raw.once('error', onError);
  reply.raw.once('close', onClose);
  reply.raw.once('error', onError);

  try {
    const snapshot = store.load(jobId);
    const lastEventId = cursor(request);
    subscription = bus.subscribe(jobId);
    const page = await eventStore.readReplayPage(jobId, lastEventId, Math.max(512, config.sseReplayMaxBytes - 512));
    if (closed) return;
    reply.hijack();
    hijacked = true;
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-request-id': request.id,
      'x-content-type-options': 'nosniff',
    });

    const write = async (payload: string): Promise<boolean> => {
      if (closed || reply.raw.destroyed) { close(); return false; }
      if (reply.raw.write(payload)) return true;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = (): void => {
          if (settled) return;
          settled = true;
          reply.raw.off('drain', finish);
          disconnectWaiters.delete(finish);
          resolve();
        };
        reply.raw.once('drain', finish);
        disconnectWaiters.add(finish);
      });
      return !closed && !reply.raw.destroyed;
    };
    const writeEvent = (event: JobEvent): Promise<boolean> => write(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\nevent: ${event.type}\n\n`);

    if (page.omittedThroughSequence > lastEventId) {
      await write(`event: replay-truncated\ndata: ${JSON.stringify({ omittedThroughSequence: page.omittedThroughSequence, retainedFromSequence: page.events[0]?.sequence ?? page.lastSequence + 1 })}\n\n`);
    }
    let lastSequence = lastEventId;
    for (const event of page.events) {
      if (!await writeEvent(event)) return;
      lastSequence = event.sequence;
    }
    heartbeat = setInterval(() => {
      if (!closed && !reply.raw.destroyed) reply.raw.write(': keepalive\n\n');
    }, 15_000);
    heartbeat.unref();
    const terminal = new Set(['succeeded', 'failed', 'cancelled']);
    while (!closed && !terminal.has(snapshot.status)) {
      const event = await subscription.next();
      if (event === undefined) break;
      if (event.sequence <= lastSequence) continue;
      if (!await writeEvent(event)) return;
      lastSequence = event.sequence;
      if (terminal.has(event.status ?? '')) break;
    }
  } finally {
    request.raw.off('close', onClose);
    request.raw.off('error', onError);
    reply.raw.off('close', onClose);
    reply.raw.off('error', onError);
    close();
    untrack();
    registry.release();
  }
}
