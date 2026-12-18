import {
  type JudgeSubmissionJobPayload,
  QueueName,
} from '@fun-code/contracts';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { QueueService } from '../../queue/queue.service';

export interface EnqueuedSubmissionJob {
  jobId: string;
  queueName: QueueName;
}

export interface SubmissionJobStatusInfo {
  jobId: string;
  state: string;
  attemptsMade: number;
  failedReason?: string;
}

const DEFAULT_JOB_ATTEMPTS = 3;
const DEFAULT_BACKOFF_MS = 1000;

@Injectable()
export class SubmissionQueueService {
  constructor(private readonly queueService: QueueService) {}

  buildJobId(tenantId: string, submissionId: string): string {
    return `judge-${tenantId}-${submissionId}`;
  }

  async enqueueSubmission(
    payload: JudgeSubmissionJobPayload,
  ): Promise<EnqueuedSubmissionJob> {
    const jobId = this.buildJobId(payload.tenantId, payload.submissionId);
    const priority = payload.priority ?? (payload.mode === 'run' ? 1 : 2);

    try {
      await this.queueService.judgeQueue.add('execute-submission', payload, {
        jobId,
        priority,
        attempts: DEFAULT_JOB_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: DEFAULT_BACKOFF_MS,
        },
        removeOnComplete: 500,
        removeOnFail: 1000,
      });
    } catch (error: unknown) {
      throw new ServiceUnavailableException({
        code: 'SUBMISSION_QUEUE_UNAVAILABLE',
        message: 'Failed to enqueue submission for judge execution',
        details: {
          submissionId: payload.submissionId,
          reason:
            error instanceof Error ? error.message : 'Queue connection error',
        },
      });
    }

    return {
      jobId,
      queueName: QueueName.JUDGE_SUBMISSIONS,
    };
  }

  async getJobStatus(
    tenantId: string,
    submissionId: string,
  ): Promise<SubmissionJobStatusInfo | null> {
    const jobId = this.buildJobId(tenantId, submissionId);
    const job = await this.queueService.judgeQueue.getJob(jobId);
    if (!job) {
      return null;
    }

    const state = await job.getState();
    return {
      jobId,
      state,
      attemptsMade: job.attemptsMade,
      failedReason: job.failedReason || undefined,
    };
  }

  async retrySubmissionJob(
    payload: JudgeSubmissionJobPayload,
  ): Promise<EnqueuedSubmissionJob> {
    const jobId = this.buildJobId(payload.tenantId, payload.submissionId);
    const existing = await this.queueService.judgeQueue.getJob(jobId);

    if (existing) {
      const state = await existing.getState();
      if (state === 'failed') {
        await existing.retry();
        return {
          jobId,
          queueName: QueueName.JUDGE_SUBMISSIONS,
        };
      }
      if (state === 'completed') {
        await existing.remove();
      }
    }

    return this.enqueueSubmission(payload);
  }
}
