import { z } from 'zod';

export const jobEventSchema = z.object({
  sequence: z.number().int().positive(),
  type: z.enum(['transition', 'log', 'telemetry']),
  atUtc: z.string().datetime({ offset: true }),
  requestId: z.string().min(1).max(200),
  attemptNumber: z.number().int().positive().optional(),
  status: z.enum(['draft', 'validating', 'queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
  stream: z.enum(['stdout', 'stderr']).optional(),
  message: z.string().max(65_536),
  reasonCode: z.string().max(100).optional(),
}).strict();

export type JobEvent = z.infer<typeof jobEventSchema>;
export type JobEventInput = Omit<JobEvent, 'sequence'>;

interface Subscriber {
  queue: JobEvent[];
  bytes: number;
  waiting?: (event: JobEvent | undefined) => void;
  closed: boolean;
}

export class EventBus {
  private readonly subscribers = new Map<string, Set<Subscriber>>();

  constructor(private readonly maxQueueEvents = 256, private readonly maxQueueBytes = 256 * 1024) {}

  publish(jobId: string, event: JobEvent): void {
    const bytes = Buffer.byteLength(JSON.stringify(event), 'utf8');
    for (const subscriber of this.subscribers.get(jobId) ?? []) {
      if (subscriber.closed) continue;
      if (subscriber.queue.length >= this.maxQueueEvents || subscriber.bytes + bytes > this.maxQueueBytes) {
        subscriber.closed = true;
        subscriber.waiting?.(undefined);
        continue;
      }
      if (subscriber.waiting !== undefined) {
        const waiting = subscriber.waiting;
        subscriber.waiting = undefined;
        waiting(event);
      } else {
        subscriber.queue.push(event);
        subscriber.bytes += bytes;
      }
    }
  }

  subscribe(jobId: string): { next: () => Promise<JobEvent | undefined>; close: () => void } {
    const subscriber: Subscriber = { queue: [], bytes: 0, closed: false };
    const subscribers = this.subscribers.get(jobId) ?? new Set<Subscriber>();
    subscribers.add(subscriber);
    this.subscribers.set(jobId, subscribers);
    return {
      next: () => {
        if (subscriber.closed) return Promise.resolve(undefined);
        const event = subscriber.queue.shift();
        if (event !== undefined) {
          subscriber.bytes -= Buffer.byteLength(JSON.stringify(event), 'utf8');
          return Promise.resolve(event);
        }
        return new Promise((resolve) => { subscriber.waiting = resolve; });
      },
      close: () => {
        subscriber.closed = true;
        subscriber.waiting?.(undefined);
        subscribers.delete(subscriber);
        if (subscribers.size === 0) this.subscribers.delete(jobId);
      },
    };
  }

  closeAll(): void {
    for (const subscribers of this.subscribers.values()) {
      for (const subscriber of subscribers) {
        subscriber.closed = true;
        subscriber.waiting?.(undefined);
      }
    }
    this.subscribers.clear();
  }
}
