import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import {
  BackgroundJobPayload,
  JudgeSubmissionJobPayload,
  QueueName,
} from '@fun-code/contracts';
import { getApiEnv } from '../config/env';

@Injectable()
export class QueueService implements OnModuleDestroy {
  public readonly connection: IORedis;
  public readonly judgeQueue: Queue<JudgeSubmissionJobPayload>;
  public readonly backgroundQueue: Queue<BackgroundJobPayload>;

  constructor() {
    const env = getApiEnv();
    this.connection = new IORedis(env.redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    this.judgeQueue = new Queue<JudgeSubmissionJobPayload>(
      QueueName.JUDGE_SUBMISSIONS,
      { connection: this.connection },
    );
    this.backgroundQueue = new Queue<BackgroundJobPayload>(
      QueueName.BACKGROUND_JOBS,
      { connection: this.connection },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.judgeQueue.close();
    await this.backgroundQueue.close();
    await this.connection.quit();
  }
}
