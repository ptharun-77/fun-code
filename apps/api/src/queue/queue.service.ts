import {
  type BackgroundJobPayload,
  type JudgeSubmissionJobPayload,
  QueueName,
} from '@fun-code/contracts';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { getApiEnv } from '../config/env';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  public readonly connection: IORedis;
  public readonly judgeQueue: Queue<JudgeSubmissionJobPayload>;
  public readonly judgeRunQueue: Queue<JudgeSubmissionJobPayload>;
  public readonly judgeSubmitQueue: Queue<JudgeSubmissionJobPayload>;
  public readonly backgroundQueue: Queue<BackgroundJobPayload>;

  constructor() {
    const env = getApiEnv();
    this.connection = new IORedis(env.redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 1000,
    });

    this.connection.on('error', (error: Error) => {
      this.logger.warn(`BullMQ Redis connection warning: ${error.message}`);
    });

    this.judgeQueue = new Queue<JudgeSubmissionJobPayload>(
      QueueName.JUDGE_SUBMISSIONS,
      { connection: this.connection },
    );
    this.judgeRunQueue = new Queue<JudgeSubmissionJobPayload>(
      QueueName.JUDGE_RUN,
      { connection: this.connection },
    );
    this.judgeSubmitQueue = new Queue<JudgeSubmissionJobPayload>(
      QueueName.JUDGE_SUBMIT,
      { connection: this.connection },
    );
    this.backgroundQueue = new Queue<BackgroundJobPayload>(
      QueueName.BACKGROUND_JOBS,
      { connection: this.connection },
    );
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await Promise.all([
        this.judgeQueue.close(),
        this.judgeRunQueue.close(),
        this.judgeSubmitQueue.close(),
        this.backgroundQueue.close(),
      ]);
      if (this.connection.status !== 'end') {
        await this.connection.quit();
      }
    } catch {
      this.connection.disconnect();
    }
  }
}
