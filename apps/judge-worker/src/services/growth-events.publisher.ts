import {
  type GrowthEventJobPayload,
  QueueName,
} from '@fun-code/contracts';
import type { Queue } from 'bullmq';

export interface GrowthEventPublisher {
  enqueueGrowthEvent(payload: GrowthEventJobPayload): Promise<string>;
}

export class BullMqGrowthEventPublisher implements GrowthEventPublisher {
  constructor(private readonly growthQueue: Queue<GrowthEventJobPayload>) {}

  buildJobId(tenantId: string, submissionId: string): string {
    return `growth-${tenantId}-${submissionId}`;
  }

  async enqueueGrowthEvent(payload: GrowthEventJobPayload): Promise<string> {
    const jobId = this.buildJobId(payload.tenantId, payload.submissionId);
    await this.growthQueue.add(QueueName.GROWTH_EVENTS, payload, {
      jobId,
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 1000,
      },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
    return jobId;
  }
}
