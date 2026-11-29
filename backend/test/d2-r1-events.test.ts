import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestEnvironment, type TestEnvironment } from './fixtures.js';
import { EventBus } from '../src/orchestration/events.js';
import { EventStore } from '../src/orchestration/eventStore.js';

const environments: TestEnvironment[] = [];
const jobId = '11111111-1111-4111-8111-111111111111';

function setup() {
  const env = createTestEnvironment();
  environments.push(env);
  const config = {
    ...env.config,
    eventMaxEvents: 6,
    eventMaxBytes: 4096,
    eventSegmentMaxEvents: 2,
    eventSegmentMaxBytes: 700,
    eventBatchMaxEvents: 3,
    eventBatchDelayMs: 1000,
    sseReplayMaxBytes: 1024,
  };
  const bus = new EventBus(8, 4096);
  return { env, config, bus, store: new EventStore(config, bus) };
}

function log(message: string) {
  return { type: 'log' as const, atUtc: new Date().toISOString(), requestId: 'event-test-0001', attemptNumber: 1, stream: 'stdout' as const, message };
}

afterEach(() => {
  for (const env of environments.splice(0)) rmSync(env.root, { recursive: true, force: true });
});

describe('D2-R1 bounded segmented event storage', () => {
  it('publishes log events only after the batch is durably committed', async () => {
    const { env, config, bus, store } = setup();
    const publish = vi.spyOn(bus, 'publish');
    const first = store.appendLog(jobId, log('first'));
    const second = store.appendLog(jobId, log('second'));
    const metaPath = path.join(env.config.home, 'events', `${jobId}.meta.json`);
    expect(existsSync(metaPath)).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    store.flushAll();
    expect(publish.mock.calls.map((call) => call[1].sequence)).toEqual([first.sequence, second.sequence]);
    expect(JSON.parse(readFileSync(metaPath, 'utf8')) as { lastSequence: number }).toMatchObject({ lastSequence: 2 });
    const restarted = new EventStore(config, new EventBus());
    await restarted.initialize();
    const replay = await restarted.readReplayPage(jobId, first.sequence - 1, 4096);
    expect(replay.events.map((event) => event.sequence)).toEqual([first.sequence, second.sequence]);
    expect(restarted.appendDurable(jobId, log('after-restart')).sequence).toBe(3);
  });

  it('rotates and prunes to explicit per-job count and byte limits with recoverable sequences', async () => {
    const { env, config, store } = setup();
    for (let index = 0; index < 12; index += 1) store.appendLog(jobId, log(`event-${index}-${'x'.repeat(80)}`));
    store.flushAll();
    const state = store.state(jobId);
    expect(state.lastSequence).toBe(12);
    expect(state.retainedEvents).toBeLessThanOrEqual(config.eventMaxEvents);
    expect(state.retainedBytes).toBeLessThanOrEqual(config.eventMaxBytes);
    expect(state.droppedEvents).toBeGreaterThan(0);
    expect(state.segments.length).toBeGreaterThan(1);
    expect(state.firstSequence).toBeGreaterThan(1);
    const files = readdirSync(path.join(env.config.home, 'events')).filter((name) => name.endsWith('.jsonl'));
    const totalBytes = files.reduce((total, name) => total + statSync(path.join(env.config.home, 'events', name)).size, 0);
    expect(totalBytes).toBeLessThanOrEqual(config.eventMaxBytes + config.eventSegmentMaxBytes);
    const page = await store.readReplayPage(jobId, state.lastSequence - 2, 4096);
    expect(page.events.map((event) => event.sequence)).toEqual([state.lastSequence - 1, state.lastSequence]);
    const restarted = new EventStore(config, new EventBus());
    await restarted.initialize();
    expect(restarted.state(jobId)).toEqual(state);
    expect(restarted.appendDurable(jobId, log('after-restart')).sequence).toBe(13);
  });

  it('bounds replay bytes, reports omitted sequences and truncates oversized event messages', async () => {
    const { config, store } = setup();
    store.appendDurable(jobId, log('x'.repeat(10_000)));
    for (let index = 0; index < 5; index += 1) store.appendDurable(jobId, log(`small-${index}`));
    const state = store.state(jobId);
    const segmentBytes = state.segments.reduce((total, segment) => total + statSync(path.join(config.home, 'events', segment.fileName)).size, 0);
    expect(segmentBytes).toBeLessThanOrEqual(config.eventMaxBytes);
    const page = await store.readReplayPage(jobId, 0, 700);
    expect(page.events.length).toBeGreaterThan(0);
    expect(page.events.at(-1)?.sequence).toBe(state.lastSequence);
    expect(page.omittedThroughSequence).toBeGreaterThan(0);
    const bytes = page.events.reduce((total, event) => total + Buffer.byteLength(`id: ${event.sequence}\ndata: ${JSON.stringify(event)}\nevent: ${event.type}\n\n`), 0);
    expect(bytes).toBeLessThanOrEqual(700);
    expect(page.events[0]?.message.length).toBeLessThan(10_000);
  });

  it('rejects a future cursor and corrupted segmented storage', async () => {
    const { env, config, store } = setup();
    store.appendDurable(jobId, log('one'));
    await expect(store.readReplayPage(jobId, 2, 1024)).rejects.toMatchObject({ code: 'EVENT_CURSOR_INVALID' });
    const state = store.state(jobId);
    const segment = state.segments[0];
    if (segment === undefined) throw new Error('Missing segment');
    writeFileSync(path.join(env.config.home, 'events', segment.fileName), `${readFileSync(path.join(env.config.home, 'events', segment.fileName), 'utf8')}{broken\n`);
    const restarted = new EventStore(config, new EventBus());
    await expect(restarted.initialize()).rejects.toMatchObject({ code: 'STORAGE_CORRUPT' });
  });
});

describe('D2-R1 bounded live event queues', () => {
  it('closes a subscriber when its single-connection byte queue exceeds the limit', async () => {
    const bus = new EventBus(2, 100);
    const subscription = bus.subscribe(jobId);
    bus.publish(jobId, { sequence: 1, type: 'log', atUtc: new Date().toISOString(), requestId: 'queue-test-0001', message: 'x'.repeat(200) });
    await expect(subscription.next()).resolves.toBeUndefined();
  });
});
