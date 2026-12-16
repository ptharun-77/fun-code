import {
  BackgroundJobPayload,
  BackgroundJobType,
  QueueName,
} from '@fun-code/contracts';
import { Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { getBackgroundWorkerConfig } from './config.js';

export interface BackgroundJobResult {
  type: BackgroundJobType;
  correlationId: string;
  handled: boolean;
}

export function processBackgroundJob(
  job: Job<BackgroundJobPayload>,
): Promise<BackgroundJobResult> {
  return Promise.resolve({
    type: job.data.type,
    correlationId: job.data.correlationId,
    handled: true,
  });
}

export function createBackgroundWorker(): {
  worker: Worker<BackgroundJobPayload, BackgroundJobResult>;
  connection: Redis;
} {
  const config = getBackgroundWorkerConfig();
  const connection = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
  });

  const worker = new Worker<BackgroundJobPayload, BackgroundJobResult>(
    QueueName.BACKGROUND_JOBS,
    processBackgroundJob,
    {
      connection,
      concurrency: config.concurrency,
    },
  );

  return { worker, connection };
}
