import {
  JudgeSubmissionJobPayload,
  QueueName,
  SubmissionStatus,
} from '@fun-code/contracts';
import { Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { getJudgeWorkerConfig } from './config.js';

export interface JudgeExecutionResult {
  submissionId: string;
  status: SubmissionStatus;
}

export function processJudgeJob(
  job: Job<JudgeSubmissionJobPayload>,
): Promise<JudgeExecutionResult> {
  return Promise.resolve({
    submissionId: job.data.submissionId,
    status: SubmissionStatus.QUEUED,
  });
}

export function createJudgeWorker(): {
  worker: Worker<JudgeSubmissionJobPayload, JudgeExecutionResult>;
  connection: Redis;
} {
  const config = getJudgeWorkerConfig();
  const connection = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
  });

  const worker = new Worker<JudgeSubmissionJobPayload, JudgeExecutionResult>(
    QueueName.JUDGE_SUBMISSIONS,
    processJudgeJob,
    {
      connection,
      concurrency: config.concurrency,
    },
  );

  return { worker, connection };
}
