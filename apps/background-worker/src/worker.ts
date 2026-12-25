import {
  type AnalyticsAggregateJobPayload,
  type BackgroundJobPayload,
  BackgroundJobType,
  type CertificatePdfJobPayload,
  type EmailNotificationJobPayload,
  type GrowthEventJobPayload,
  QueueName,
  type RosterImportJobPayload,
  type UsageMeteringJobPayload,
} from '@fun-code/contracts';
import { type Job, Queue, Worker, type WorkerOptions } from 'bullmq';
import * as admin from 'firebase-admin';
import { Redis } from 'ioredis';
import { createHash } from 'node:crypto';
import {
  type BackgroundWorkerConfig,
  getBackgroundWorkerConfig,
} from './config.js';
import {
  type AnalyticsEventProcessResult,
  processGrowthOrSubmissionEvent,
  refreshActiveStudentWindows,
  relayPendingGrowthOutboxFromBackground,
} from './jobs/analytics.job.js';
import {
  type AnalyticsAggregateResult,
  processAnalyticsAggregateJob,
} from './processors/analytics-aggregates.processor.js';
import {
  type CertificatePdfProcessResult,
  processCertificatePdfJob,
} from './processors/certificates-pdf.processor.js';
import {
  type EmailNotificationProcessResult,
  processEmailNotificationJob,
} from './processors/email-notifications.processor.js';
import {
  processRosterImportJob,
  type RosterImportProcessResult,
} from './processors/roster-imports.processor.js';
import {
  buildUsageAlertJobId as buildAlertJobId,
  processUsageMeteringJob,
  relayPendingUsageOutbox,
  type UsageMeteringProcessResult,
} from './processors/usage-metering.processor.js';
import {
  type BackgroundEmailAdapter,
  type BackgroundStorageAdapter,
  createBackgroundEmailAdapter,
  createBackgroundStorageAdapter,
} from './services/adapters.js';
import { DeadLetterService } from './services/dead-letter.service.js';
import { sanitizeErrorMessage } from './services/error-sanitizer.js';
import { getBackgroundFirestore } from './services/firebase-admin.js';

export interface BackgroundJobResult {
  type: BackgroundJobType;
  correlationId: string;
  handled: boolean;
}

export interface BackgroundWorkersBundle {
  /** Preserved for backward compatibility with T1-T4 single-worker callers. */
  worker: Worker<BackgroundJobPayload, BackgroundJobResult>;
  workers: {
    certificatesPdf: Worker<CertificatePdfJobPayload, CertificatePdfProcessResult>;
    rosterImports: Worker<RosterImportJobPayload, RosterImportProcessResult>;
    analyticsAggregates: Worker<
      AnalyticsAggregateJobPayload,
      AnalyticsAggregateResult
    >;
    usageMetering: Worker<UsageMeteringJobPayload, UsageMeteringProcessResult>;
    emailNotifications: Worker<
      EmailNotificationJobPayload,
      EmailNotificationProcessResult
    >;
    growthEvents: Worker<GrowthEventJobPayload, AnalyticsEventProcessResult>;
    legacyBackgroundJobs: Worker<BackgroundJobPayload, BackgroundJobResult>;
  };
  emailQueue: Queue<EmailNotificationJobPayload>;
  usageMeteringQueue: Queue<UsageMeteringJobPayload>;
  connection: Redis;
  deadLetterService: DeadLetterService;
  runRecoveryTick: () => Promise<void>;
  close: () => Promise<void>;
}

export interface CreateBackgroundWorkerDependencies {
  config?: BackgroundWorkerConfig;
  connection?: Redis;
  getDb?: () => admin.firestore.Firestore;
  storage?: BackgroundStorageAdapter;
  email?: BackgroundEmailAdapter;
}

export function buildEmailJobId(
  tenantId: string,
  idempotencyKey: string,
): string {
  const digest = createHash('sha256')
    .update(`${tenantId}:${idempotencyKey}`)
    .digest('hex');
  return `email-${digest}`;
}

export function buildUsageAlertJobId(
  outboxId: string,
  attemptEpoch = 1,
): string {
  return buildAlertJobId(outboxId, attemptEpoch);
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

export function createBackgroundWorker(
  deps: CreateBackgroundWorkerDependencies = {},
): BackgroundWorkersBundle {
  const config = deps.config ?? getBackgroundWorkerConfig();
  const connection =
    deps.connection ??
    new Redis(config.redisUrl, {
      maxRetriesPerRequest: null,
    });

  const getDb = deps.getDb ?? (() => getBackgroundFirestore(config));
  const storage = deps.storage ?? createBackgroundStorageAdapter(config);
  const email = deps.email ?? createBackgroundEmailAdapter(config);
  const deadLetterService = new DeadLetterService(
    getDb,
    console,
    config.deadLetterSpoolDir,
  );

  const defaultQueueJobOptions = {
    attempts: 3,
    backoff: {
      type: 'exponential' as const,
      delay: 2000,
    },
    removeOnComplete: 500,
    removeOnFail: 1000,
  };

  const emailQueue = new Queue<EmailNotificationJobPayload>(
    QueueName.EMAIL_NOTIFICATIONS,
    {
      connection,
      defaultJobOptions: defaultQueueJobOptions,
    },
  );

  const usageMeteringQueue = new Queue<UsageMeteringJobPayload>(
    QueueName.USAGE_METERING,
    {
      connection,
      defaultJobOptions: defaultQueueJobOptions,
    },
  );

  const enqueueEmail = async (
    payload: EmailNotificationJobPayload,
  ): Promise<void> => {
    await emailQueue.add('send-email-notification', payload, {
      jobId: buildEmailJobId(payload.tenantId, payload.idempotencyKey),
    });
  };

  const enqueueUsageAlert = async (
    payload: UsageMeteringJobPayload,
    outboxId: string,
    attemptEpoch: number,
  ): Promise<void> => {
    await usageMeteringQueue.add('usage-threshold-alert', payload, {
      jobId: buildUsageAlertJobId(outboxId, attemptEpoch),
    });
  };

  const pendingDeadLetterWrites = new Set<Promise<void>>();

  const baseWorkerOptions: WorkerOptions = {
    connection,
    concurrency: config.concurrency,
  };

  const attachWorkerLifecycle = <TData, TResult>(
    queueName: QueueName,
    processor: (job: Job<TData>) => Promise<TResult>,
  ): Worker<TData, TResult> => {
    const worker = new Worker<TData, TResult>(
      queueName,
      processor,
      baseWorkerOptions,
    );

    worker.on('failed', (job, error) => {
      const writePromise = Promise.resolve()
        .then(() =>
          deadLetterService.recordIfFinalFailure(
            queueName,
            job as Job<unknown> | undefined,
            error,
          ),
        )
        .then(() => undefined)
        .catch((recordErr: unknown) => {
          console.error(
            `[background-worker] Dead-letter persistence error for "${queueName}": ${sanitizeErrorMessage(recordErr)}`,
          );
        })
        .finally(() => {
          pendingDeadLetterWrites.delete(writePromise);
        });

      pendingDeadLetterWrites.add(writePromise);
    });

    return worker;
  };

  const certificatesPdf = attachWorkerLifecycle<
    CertificatePdfJobPayload,
    CertificatePdfProcessResult
  >(QueueName.CERTIFICATES_PDF, (job) =>
    processCertificatePdfJob(job.data, { db: getDb(), storage }),
  );

  const rosterImports = attachWorkerLifecycle<
    RosterImportJobPayload,
    RosterImportProcessResult
  >(QueueName.ROSTER_IMPORTS, (job) =>
    processRosterImportJob(job.data, {
      db: getDb(),
      config,
      storage,
      enqueueEmail,
    }),
  );

  const analyticsAggregates = attachWorkerLifecycle<
    AnalyticsAggregateJobPayload,
    AnalyticsAggregateResult
  >(QueueName.ANALYTICS_AGGREGATES, (job) =>
    processAnalyticsAggregateJob(job.data, { db: getDb() }),
  );

  const usageMetering = attachWorkerLifecycle<
    UsageMeteringJobPayload,
    UsageMeteringProcessResult
  >(QueueName.USAGE_METERING, (job) =>
    processUsageMeteringJob(job.data, { db: getDb(), enqueueEmail }),
  );

  const emailNotifications = attachWorkerLifecycle<
    EmailNotificationJobPayload,
    EmailNotificationProcessResult
  >(QueueName.EMAIL_NOTIFICATIONS, (job) =>
    processEmailNotificationJob(job.data, { db: getDb(), email }),
  );

  const growthEvents = attachWorkerLifecycle<
    GrowthEventJobPayload,
    AnalyticsEventProcessResult
  >(QueueName.GROWTH_EVENTS, (job) =>
    processGrowthOrSubmissionEvent(job.data, { db: getDb() }),
  );

  // Preserved for T1-T4 backward compatibility
  const legacyBackgroundJobs = attachWorkerLifecycle<
    BackgroundJobPayload,
    BackgroundJobResult
  >(QueueName.BACKGROUND_JOBS, processBackgroundJob);

  const allWorkers = [
    certificatesPdf,
    rosterImports,
    analyticsAggregates,
    usageMetering,
    emailNotifications,
    growthEvents,
    legacyBackgroundJobs,
  ];

  let recoveryInFlight = false;
  const runRecoveryTick = async (): Promise<void> => {
    if (recoveryInFlight) {
      return;
    }
    recoveryInFlight = true;
    try {
      const db = getDb();
      await deadLetterService.recoverPendingDeadLetters();
      await relayPendingUsageOutbox({
        db,
        enqueueUsageAlert,
      });
      await relayPendingGrowthOutboxFromBackground({ db });
      await refreshActiveStudentWindows({ db });
    } catch {
      // Recovery errors are handled internally per step; never crash the worker
    } finally {
      recoveryInFlight = false;
    }
  };

  let recoveryTimer: ReturnType<typeof setInterval> | null = null;
  if (config.recoveryIntervalMs > 0) {
    recoveryTimer = setInterval(() => {
      void runRecoveryTick();
    }, config.recoveryIntervalMs);
    recoveryTimer.unref();
  }

  let closingPromise: Promise<void> | null = null;
  const close = async (): Promise<void> => {
    if (closingPromise) {
      return closingPromise;
    }

    closingPromise = (async () => {
      if (recoveryTimer) {
        clearInterval(recoveryTimer);
        recoveryTimer = null;
      }

      const drainTask = async (): Promise<void> => {
        await Promise.allSettled(allWorkers.map((w) => w.close()));
        while (pendingDeadLetterWrites.size > 0) {
          await Promise.allSettled(Array.from(pendingDeadLetterWrites));
        }
        await deadLetterService.recoverPendingDeadLetters();
        await Promise.allSettled([
          emailQueue.close(),
          usageMeteringQueue.close(),
          email.close ? email.close() : Promise.resolve(),
        ]);
        if (connection.status !== 'end') {
          await connection.quit();
        }
      };

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          drainTask(),
          new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              connection.disconnect();
              resolve();
            }, config.shutdownTimeoutMs);
          }),
        ]);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    })();

    return closingPromise;
  };

  return {
    worker: legacyBackgroundJobs,
    workers: {
      certificatesPdf,
      rosterImports,
      analyticsAggregates,
      usageMetering,
      emailNotifications,
      growthEvents,
      legacyBackgroundJobs,
    },
    emailQueue,
    usageMeteringQueue,
    connection,
    deadLetterService,
    runRecoveryTick,
    close,
  };
}
