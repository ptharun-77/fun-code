import { QueueName } from '@fun-code/contracts';
import type { QueueOptions } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';

const constructedQueues: Array<{
  name: string;
  opts: QueueOptions;
  close: ReturnType<typeof vi.fn>;
}> = [];

const quitMock = vi.fn().mockResolvedValue('OK');
const disconnectMock = vi.fn();

vi.mock('ioredis', () => {
  class MockIORedis {
    public status = 'ready';
    public on = vi.fn();
    public quit = quitMock;
    public disconnect = disconnectMock;
  }
  return { default: MockIORedis };
});

vi.mock('bullmq', () => {
  class MockQueue {
    public readonly close = vi.fn().mockResolvedValue(undefined);
    constructor(
      public readonly name: string,
      public readonly opts: QueueOptions,
    ) {
      constructedQueues.push({ name, opts, close: this.close });
    }
  }
  return { Queue: MockQueue };
});

import {
  BACKGROUND_QUEUE_DEFAULT_JOB_OPTIONS,
  QueueService,
} from './queue.service';

describe('QueueService Stage 1 queues, configuration & shutdown', () => {
  afterEach(() => {
    constructedQueues.length = 0;
    quitMock.mockClear();
    disconnectMock.mockClear();
  });

  it('creates all existing T1-T5 queues and all five T6 background queues with retry/backoff defaults', () => {
    const service = new QueueService();

    const createdNames = constructedQueues.map((q) => q.name);
    expect(createdNames).toEqual([
      QueueName.JUDGE_SUBMISSIONS,
      QueueName.JUDGE_RUN,
      QueueName.JUDGE_SUBMIT,
      QueueName.BACKGROUND_JOBS,
      QueueName.CERTIFICATES_PDF,
      QueueName.ROSTER_IMPORTS,
      QueueName.ANALYTICS_AGGREGATES,
      QueueName.USAGE_METERING,
      QueueName.EMAIL_NOTIFICATIONS,
    ]);

    expect(service.certificatesPdfQueue).toBeDefined();
    expect(service.rosterImportsQueue).toBeDefined();
    expect(service.analyticsAggregatesQueue).toBeDefined();
    expect(service.usageMeteringQueue).toBeDefined();
    expect(service.emailNotificationsQueue).toBeDefined();

    const expectedBackgroundQueues: ReadonlyArray<string> = [
      QueueName.CERTIFICATES_PDF,
      QueueName.ROSTER_IMPORTS,
      QueueName.ANALYTICS_AGGREGATES,
      QueueName.USAGE_METERING,
      QueueName.EMAIL_NOTIFICATIONS,
    ];
    const backgroundQueues = constructedQueues.filter((q) =>
      expectedBackgroundQueues.includes(q.name),
    );

    expect(backgroundQueues).toHaveLength(5);
    for (const q of backgroundQueues) {
      expect(q.opts.defaultJobOptions).toEqual(
        expect.objectContaining({
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 2000,
          },
        }),
      );
    }

    expect(BACKGROUND_QUEUE_DEFAULT_JOB_OPTIONS.attempts).toBe(3);
    expect(BACKGROUND_QUEUE_DEFAULT_JOB_OPTIONS.backoff).toEqual({
      type: 'exponential',
      delay: 2000,
    });
  });

  it('closes all queues and quits the Redis connection during onModuleDestroy', async () => {
    const service = new QueueService();
    expect(constructedQueues).toHaveLength(9);

    await service.onModuleDestroy();

    for (const q of constructedQueues) {
      expect(q.close).toHaveBeenCalledTimes(1);
    }
    expect(quitMock).toHaveBeenCalledTimes(1);
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it('still attempts closing remaining queues even if one queue close fails', async () => {
    const service = new QueueService();
    constructedQueues[0]?.close.mockRejectedValueOnce(new Error('close error'));

    await service.onModuleDestroy();

    for (const q of constructedQueues) {
      expect(q.close).toHaveBeenCalledTimes(1);
    }
    expect(quitMock).toHaveBeenCalledTimes(1);
  });
});
