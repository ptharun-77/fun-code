import {
  type AnalyticsAggregateJobPayload,
  type BackgroundJobPayload,
  type CertificatePdfJobPayload,
  type EmailNotificationJobPayload,
  type JudgeSubmissionJobPayload,
  QueueName,
  type RosterImportJobPayload,
  type UsageMeteringJobPayload,
} from '@fun-code/contracts';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { type JobsOptions, Queue } from 'bullmq';
import IORedis from 'ioredis';
import { getApiEnv } from '../config/env';

export const BACKGROUND_QUEUE_DEFAULT_JOB_OPTIONS: Readonly<JobsOptions> = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: 500,
  removeOnFail: 1000,
};

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  public readonly connection: IORedis;
  public readonly judgeQueue: Queue<JudgeSubmissionJobPayload>;
  public readonly judgeRunQueue: Queue<JudgeSubmissionJobPayload>;
  public readonly judgeSubmitQueue: Queue<JudgeSubmissionJobPayload>;
  public readonly backgroundQueue: Queue<BackgroundJobPayload>;
  public readonly certificatesPdfQueue: Queue<CertificatePdfJobPayload>;
  public readonly rosterImportsQueue: Queue<RosterImportJobPayload>;
  public readonly analyticsAggregatesQueue: Queue<AnalyticsAggregateJobPayload>;
  public readonly usageMeteringQueue: Queue<UsageMeteringJobPayload>;
  public readonly emailNotificationsQueue: Queue<EmailNotificationJobPayload>;
  private readonly managedQueues: Array<{ close: () => Promise<void> }>;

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

    this.certificatesPdfQueue =
      this.createBackgroundQueue<CertificatePdfJobPayload>(
        QueueName.CERTIFICATES_PDF,
      );
    this.rosterImportsQueue =
      this.createBackgroundQueue<RosterImportJobPayload>(
        QueueName.ROSTER_IMPORTS,
      );
    this.analyticsAggregatesQueue =
      this.createBackgroundQueue<AnalyticsAggregateJobPayload>(
        QueueName.ANALYTICS_AGGREGATES,
      );
    this.usageMeteringQueue =
      this.createBackgroundQueue<UsageMeteringJobPayload>(
        QueueName.USAGE_METERING,
      );
    this.emailNotificationsQueue =
      this.createBackgroundQueue<EmailNotificationJobPayload>(
        QueueName.EMAIL_NOTIFICATIONS,
      );

    this.managedQueues = [
      this.judgeQueue,
      this.judgeRunQueue,
      this.judgeSubmitQueue,
      this.backgroundQueue,
      this.certificatesPdfQueue,
      this.rosterImportsQueue,
      this.analyticsAggregatesQueue,
      this.usageMeteringQueue,
      this.emailNotificationsQueue,
    ];
  }

  private createBackgroundQueue<TPayload>(queueName: QueueName): Queue<TPayload> {
    return new Queue<TPayload>(queueName, {
      connection: this.connection,
      defaultJobOptions: {
        ...BACKGROUND_QUEUE_DEFAULT_JOB_OPTIONS,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
      },
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await Promise.allSettled(this.managedQueues.map((q) => q.close()));
      if (this.connection.status !== 'end') {
        await this.connection.quit();
      }
    } catch {
      this.connection.disconnect();
    }
  }
}
