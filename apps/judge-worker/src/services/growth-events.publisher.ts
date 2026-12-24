import {
  type GrowthEventJobPayload,
  QueueName,
} from '@fun-code/contracts';
import { growthEventJobSchema } from '@fun-code/validation';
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
    const validatedPayload = growthEventJobSchema.parse(payload);
    const jobId = this.buildJobId(
      validatedPayload.tenantId,
      validatedPayload.submissionId,
    );
    await this.growthQueue.add(QueueName.GROWTH_EVENTS, validatedPayload, {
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
