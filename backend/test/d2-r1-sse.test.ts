import { EventEmitter } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestEnvironment, type TestEnvironment } from './fixtures.js';
import { EventBus } from '../src/orchestration/events.js';
import { EventStore } from '../src/orchestration/eventStore.js';
import type { JobStore } from '../src/orchestration/jobStore.js';
import { SseRegistry, streamJobEvents } from '../src/http/sse.js';

const environments: TestEnvironment[] = [];
const jobId = '11111111-1111-4111-8111-111111111111';

interface MockRaw extends EventEmitter {
  destroyed: boolean;
  writeHead: (status: number, headers: Record<string, string>) => void;
  write: (payload: string) => boolean;
  end: () => void;
}

function responseRaw(writeResult = true): MockRaw {
  const raw = new EventEmitter() as MockRaw;
  raw.destroyed = false;
  raw.writeHead = () => undefined;
  raw.write = () => writeResult;
  raw.end = () => { raw.destroyed = true; };
  return raw;
}

function setup(status: 'running' | 'succeeded' = 'running') {
  const env = createTestEnvironment();
  environments.push(env);
  const bus = new EventBus(16, 64 * 1024);
  const store = new EventStore(env.config, bus);
  const registry = new SseRegistry(2);
  const jobStore = { load: () => ({ id: jobId, status }) } as unknown as JobStore;
  return { env, bus, eventStore: store, registry, jobStore };
}

function seed(store: EventStore, count: number): void {
  for (let sequence = 1; sequence <= count; sequence += 1) {
    store.appendDurable(jobId, { type: 'log', atUtc: new Date().toISOString(), requestId: 'sse-test-0001', attemptNumber: 1, stream: 'stdout', message: `event-${sequence}` });
  }
}

async function immediate(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

afterEach(() => {
  for (const env of environments.splice(0)) rmSync(env.root, { recursive: true, force: true });
});

describe('D2-R1 SSE cancellation and limits', () => {
  it('settles a pending drain wait on disconnect and removes the drain listener', async () => {
    const { env, bus, eventStore, registry, jobStore } = setup();
    seed(eventStore, 1);
    const request = new EventEmitter() as EventEmitter & { id: string; headers: Record<string, string> };
    request.id = 'sse-test-0001';
    request.headers = {};
    const response = responseRaw(false);
    let settled = false;
    const operation = streamJobEvents(
      { raw: request, id: request.id, headers: request.headers } as unknown as FastifyRequest,
      { raw: response, hijack: () => undefined } as unknown as FastifyReply,
      env.config, jobStore, bus, jobId, { eventStore, registry },
    ).finally(() => { settled = true; });
    await vi.waitFor(() => expect(response.listenerCount('drain')).toBe(1));
    expect(settled).toBe(false);
    request.emit('close');
    await operation;
    expect(settled).toBe(true);
    expect(response.listenerCount('drain')).toBe(0);
    expect(response.destroyed).toBe(true);
  });

  it('unblocks a live SSE wait when the service closes all subscribers', async () => {
    const { env, bus, eventStore, registry, jobStore } = setup();
    const request = new EventEmitter() as EventEmitter & { id: string; headers: Record<string, string> };
    request.id = 'sse-test-0002';
    request.headers = {};
    const response = responseRaw();
    const operation = streamJobEvents(
      { raw: request, id: request.id, headers: request.headers } as unknown as FastifyRequest,
      { raw: response, hijack: () => undefined } as unknown as FastifyReply,
      env.config, jobStore, bus, jobId, { eventStore, registry },
    );
    await immediate();
    bus.closeAll();
    await operation;
    expect(response.destroyed).toBe(true);
  });

  it('unblocks a backpressured stream when the SSE registry closes all connections', async () => {
    const { env, bus, eventStore, registry, jobStore } = setup();
    seed(eventStore, 1);
    const request = new EventEmitter() as EventEmitter & { id: string; headers: Record<string, string> };
    request.id = 'sse-test-0004';
    request.headers = {};
    const response = responseRaw(false);
    const operation = streamJobEvents(
      { raw: request, id: request.id, headers: request.headers } as unknown as FastifyRequest,
      { raw: response, hijack: () => undefined } as unknown as FastifyReply,
      env.config, jobStore, bus, jobId, { eventStore, registry },
    );
    await vi.waitFor(() => expect(response.listenerCount('drain')).toBe(1));
    registry.closeAll();
    await operation;
    expect(response.listenerCount('drain')).toBe(0);
  });

  it('resumes after Last-Event-ID without replaying earlier events', async () => {
    const { env, bus, eventStore, registry, jobStore } = setup('succeeded');
    seed(eventStore, 3);
    const request = new EventEmitter() as EventEmitter & { id: string; headers: Record<string, string> };
    request.id = 'sse-test-0003';
    request.headers = { 'last-event-id': '1' };
    const response = responseRaw();
    const output: string[] = [];
    response.write = (payload) => { output.push(payload); return true; };
    await streamJobEvents(
      { raw: request, id: request.id, headers: request.headers } as unknown as FastifyRequest,
      { raw: response, hijack: () => undefined } as unknown as FastifyReply,
      env.config, jobStore, bus, jobId, { eventStore, registry },
    );
    const text = output.join('');
    expect(text).toContain('id: 2\n');
    expect(text).toContain('id: 3\n');
    expect(text).not.toContain('id: 1\n');
  });

  it('enforces the global SSE connection limit', () => {
    const registry = new SseRegistry(1);
    registry.acquire();
    expect(() => registry.acquire()).toThrowError(expect.objectContaining({ code: 'SSE_CONNECTION_LIMIT' }));
    registry.release();
    expect(() => registry.acquire()).not.toThrow();
  });

  it('does not load an entire event segment into the replay result', async () => {
    const { env, eventStore } = setup('succeeded');
    seed(eventStore, 3);
    const page = await eventStore.readReplayPage(jobId, 0, 400);
    expect(page.events.length).toBeLessThan(3);
    expect(page.omittedThroughSequence).toBeGreaterThan(0);
    expect(readFileSync(path.join(env.config.home, 'events', `${jobId}.meta.json`), 'utf8')).toContain('vram-event-store/1');
  });
});
