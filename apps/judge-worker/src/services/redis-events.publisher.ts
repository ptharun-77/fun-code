import {
  SUBMISSION_EVENTS_REDIS_CHANNEL,
  type SubmissionStatusEventPayload,
} from '@fun-code/contracts';
import { submissionStatusEventSchema } from '@fun-code/validation';
import type { Redis } from 'ioredis';

export interface SubmissionEventPublisher {
  publishStatus(payload: SubmissionStatusEventPayload): Promise<void>;
}

export class RedisSubmissionEventPublisher implements SubmissionEventPublisher {
  constructor(private readonly redis: Redis) {}

  async publishStatus(payload: SubmissionStatusEventPayload): Promise<void> {
    const validated = submissionStatusEventSchema.parse(payload);
    await this.redis.publish(
      SUBMISSION_EVENTS_REDIS_CHANNEL,
      JSON.stringify(validated),
    );
  }
}
