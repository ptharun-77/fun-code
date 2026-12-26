import {
  CheckerType,
  type GrowthEventJobPayload,
  type JudgeSubmissionJobPayload,
  QueueName,
  SubmissionStatus,
  type SubmissionTestcaseResult,
  Verdict,
} from '@fun-code/contracts';
import { DelayedError, type Job, Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  evaluateTestcaseOutput,
  validateReadOnlySql,
} from './checkers/testcase-checkers.js';
import { getJudgeWorkerConfig, type JudgeWorkerConfig } from './config.js';
import { DockerSandboxRunner } from './sandbox/docker-runner.js';
import { MockSandboxRunner } from './sandbox/mock-runner.js';
import { sanitizeOutputForStorage } from './sandbox/output-sanitizer.js';
import type { SandboxExecutor } from './sandbox/sandbox.types.js';
import { FairnessCoordinator } from './services/fairness-coordinator.js';
import {
  buildGrowthOutboxId,
  FirestoreJudgeRepository,
  type JudgeRepository,
} from './services/firestore-judge.repository.js';
import {
  BullMqGrowthEventPublisher,
  type GrowthEventPublisher,
} from './services/growth-events.publisher.js';
import {
  RedisSubmissionEventPublisher,
  type SubmissionEventPublisher,
} from './services/redis-events.publisher.js';

export interface JudgeExecutionResult {
  submissionId: string;
  tenantId: string;
  status: SubmissionStatus;
  verdict: Verdict;
  runtimeMs: number;
  memoryKb: number;
  passedCount: number;
  totalCount: number;
  growthEventEnqueued: boolean;
}

export interface JudgeProcessorDependencies {
  repository: JudgeRepository;
  sandbox: SandboxExecutor;
  eventPublisher: SubmissionEventPublisher;
  growthPublisher: GrowthEventPublisher;
  fairness: FairnessCoordinator;
  config: JudgeWorkerConfig;
}

class GrowthOutboxEnqueueError extends Error {
  constructor(causeMessage: string) {
    super(`Growth outbox enqueue failed after submission finalization: ${causeMessage}`);
    this.name = 'GrowthOutboxEnqueueError';
  }
}

export class JudgeProcessor {
  constructor(private readonly deps: JudgeProcessorDependencies) {}

  async process(
    job: Job<JudgeSubmissionJobPayload>,
    priorityOverride?: number,
    token?: string,
  ): Promise<JudgeExecutionResult> {
    const payload = job.data;
    const priority =
      priorityOverride ?? payload.priority ?? (payload.mode === 'run' ? 1 : 2);

    const acquired = this.deps.fairness.tryAcquire(payload.tenantId, priority);
    if (!acquired) {
      if (typeof job.moveToDelayed === 'function' && token) {
        await job.moveToDelayed(Date.now() + 250, token);
      }
      throw new DelayedError(
        `Per-tenant fairness delay for tenant ${payload.tenantId}`,
      );
    }

    try {
      return await this.executeSubmission(payload);
    } catch (error: unknown) {
      if (error instanceof GrowthOutboxEnqueueError) {
        // Submission was already durably finalized and its growthEventsOutbox entry stays PENDING;
        // do NOT overwrite the finalized verdict with SYSTEM_ERROR on final attempt.
        throw error;
      }
      const maxAttempts = job.opts.attempts ?? 1;
      const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;
      if (isFinalAttempt) {
        const sanitizedErr = sanitizeOutputForStorage(
          error instanceof Error ? error.message : 'Internal judge failure',
        );
        try {
          await this.deps.eventPublisher.publishStatus({
            submissionId: payload.submissionId,
            tenantId: payload.tenantId,
            userId: payload.userId,
            status: SubmissionStatus.COMPLETED,
            verdict: Verdict.SYSTEM_ERROR,
            errorMessage: sanitizedErr,
            updatedAt: new Date().toISOString(),
          });
        } catch {
          // Best-effort event emission on final failure
        }
      }
      throw error;
    } finally {
      this.deps.fairness.release(payload.tenantId, priority);
    }
  }

  private async publishGrowthEventDurably(
    outboxId: string,
    tenantId: string,
    submissionId: string,
    growthPayload: GrowthEventJobPayload,
  ): Promise<void> {
    try {
      await this.deps.growthPublisher.enqueueGrowthEvent(growthPayload);
    } catch (err: unknown) {
      const errorMessage =
        err instanceof Error ? err.message : 'Growth queue unavailable';
      if (this.deps.repository.recordGrowthEventPublishError) {
        try {
          await this.deps.repository.recordGrowthEventPublishError({
            outboxId,
            errorMessage,
          });
        } catch {
          // Keep outbox PENDING if updating failure metadata fails
        }
      }
      throw new GrowthOutboxEnqueueError(errorMessage);
    }

    if (this.deps.repository.markGrowthEventPublished) {
      try {
        await this.deps.repository.markGrowthEventPublished({
          outboxId,
          tenantId,
          submissionId,
        });
      } catch {
        // Growth event is already enqueued in BullMQ with deterministic jobId & idempotencyKey
      }
    }
  }

  private async executeSubmission(
    payload: JudgeSubmissionJobPayload,
  ): Promise<JudgeExecutionResult> {
    const ctx = await this.deps.repository.loadExecutionContext({
      tenantId: payload.tenantId,
      submissionId: payload.submissionId,
      problemVersionId: payload.problemVersionId,
      testSuiteId: payload.testSuiteId,
    });

    // Fast-path retries when submission was already finalized in Firestore,
    // recovering any pending durable outbox without re-running user containers.
    if (ctx.submission.status === SubmissionStatus.COMPLETED) {
      const pendingOutbox = await this.deps.repository.getPendingGrowthOutbox?.(
        payload.tenantId,
        payload.submissionId,
      );
      let growthEventEnqueued = false;
      if (pendingOutbox) {
        await this.publishGrowthEventDurably(
          pendingOutbox.outboxId,
          payload.tenantId,
          payload.submissionId,
          pendingOutbox.payload,
        );
        growthEventEnqueued = true;
      }
      return {
        submissionId: payload.submissionId,
        tenantId: payload.tenantId,
        status: SubmissionStatus.COMPLETED,
        verdict: ctx.submission.verdict ?? Verdict.SYSTEM_ERROR,
        runtimeMs: ctx.submission.executionTimeMs ?? 0,
        memoryKb: ctx.submission.memoryUsedKb ?? 0,
        passedCount: ctx.submission.passedTestCount,
        totalCount: ctx.submission.totalTestCount,
        growthEventEnqueued,
      };
    }

    const sourceCode = ctx.submission.sourceCode || payload.sourceCode;
    const timeLimitMs = Math.min(
      ctx.problemVersion.timeLimitMs || payload.timeLimitMs,
      payload.runtime.timeoutMs || this.deps.config.defaultTimeoutMs,
    );
    const memoryLimitMb = Math.min(
      ctx.problemVersion.memoryLimitMb || payload.memoryLimitMb,
      payload.runtime.memoryMb || this.deps.config.defaultMemoryLimitMb,
    );

    await this.publishStage(payload, SubmissionStatus.DISPATCHED);

    const checkerConfig = ctx.problemVersion.checkerConfig;
    const testCases = ctx.testSuite.testCases;
    const testcaseResults: Array<
      Omit<SubmissionTestcaseResult, 'createdAt' | 'updatedAt'>
    > = [];

    let overallVerdict: Verdict = Verdict.ACCEPTED;
    let passedCount = 0;
    let maxRuntimeMs = 0;
    let maxMemoryKb = 0;
    let earnedWeight = 0;
    const totalWeight = testCases.reduce((sum, tc) => sum + tc.weight, 0);
    let compileOutput: string | undefined;
    let errorMessage: string | undefined;

    if (checkerConfig?.type === CheckerType.SQL_READONLY) {
      const sqlCheck = validateReadOnlySql(sourceCode);
      if (!sqlCheck.valid) {
        overallVerdict = Verdict.RUNTIME_ERROR;
        errorMessage = sanitizeOutputForStorage(
          sqlCheck.reason ?? 'Disallowed SQL query',
        );
      } else {
        await this.publishStage(payload, SubmissionStatus.RUNNING);
        await this.publishStage(payload, SubmissionStatus.TESTING);

        for (const tc of testCases) {
          const seedParts = [
            checkerConfig.sqlSchema ?? '',
            checkerConfig.sqlSeed ?? '',
            tc.sqlSchema ?? '',
            tc.sqlSeed ?? '',
            tc.input,
          ].filter((s) => s.trim().length > 0);
          const seedSql = seedParts.join('\n');

          const execRes = await this.deps.sandbox.executeSqlReadOnly(
            payload.submissionId,
            sourceCode,
            seedSql,
            payload.runtime.dockerImage,
            timeLimitMs,
            memoryLimitMb,
          );

          maxRuntimeMs = Math.max(maxRuntimeMs, execRes.runtimeMs);
          maxMemoryKb = Math.max(maxMemoryKb, execRes.memoryKb);

          let tcVerdict = execRes.verdict;
          let tcPassed = false;
          let tcError = execRes.stderr || undefined;

          if (tcVerdict === Verdict.ACCEPTED) {
            const evalRes = evaluateTestcaseOutput(
              execRes.rawStdout,
              tc.expectedOutput,
              checkerConfig,
            );
            tcVerdict = evalRes.verdict;
            tcPassed = evalRes.passed;
            if (!tcPassed && !tcError) {
              tcError = evalRes.reason;
            }
          }

          if (tcPassed) {
            passedCount += 1;
            earnedWeight += tc.weight;
          } else if (overallVerdict === Verdict.ACCEPTED) {
            overallVerdict = tcVerdict;
            if (tcError) {
              errorMessage = sanitizeOutputForStorage(tcError);
            }
          }

          testcaseResults.push({
            id: tc.id,
            submissionId: payload.submissionId,
            tenantId: payload.tenantId,
            testcaseId: tc.id,
            isHidden: tc.isHidden,
            verdict: tcVerdict,
            passed: tcPassed,
            runtimeMs: execRes.runtimeMs,
            memoryKb: execRes.memoryKb,
            actualOutput: tc.isHidden ? undefined : execRes.stdout,
            expectedOutput: tc.isHidden
              ? undefined
              : sanitizeOutputForStorage(tc.expectedOutput),
            errorMessage: tcError ? sanitizeOutputForStorage(tcError) : undefined,
          });
        }
      }
    } else {
      const workspace = await this.deps.sandbox.createIsolatedWorkspace(
        payload.submissionId,
        payload.languageId,
        sourceCode,
      );

      try {
        if (payload.runtime.compileCmd) {
          await this.publishStage(payload, SubmissionStatus.COMPILING);
          const compileRes = await this.deps.sandbox.compile(
            workspace.workDir,
            payload.runtime,
            timeLimitMs,
            memoryLimitMb,
          );
          maxRuntimeMs = Math.max(maxRuntimeMs, compileRes.runtimeMs);
          maxMemoryKb = Math.max(maxMemoryKb, compileRes.memoryKb);

          if (compileRes.verdict !== Verdict.ACCEPTED) {
            overallVerdict = compileRes.verdict;
            compileOutput = compileRes.stderr || compileRes.stdout;
            errorMessage = sanitizeOutputForStorage(
              compileOutput || `Compilation failed (${compileRes.verdict})`,
            );
          }
        }

        if (overallVerdict === Verdict.ACCEPTED) {
          await this.publishStage(payload, SubmissionStatus.RUNNING);
          await this.publishStage(payload, SubmissionStatus.TESTING);

          for (const tc of testCases) {
            const execRes = await this.deps.sandbox.execute(
              workspace.workDir,
              payload.runtime,
              tc.input,
              timeLimitMs,
              memoryLimitMb,
            );

            maxRuntimeMs = Math.max(maxRuntimeMs, execRes.runtimeMs);
            maxMemoryKb = Math.max(maxMemoryKb, execRes.memoryKb);

            let tcVerdict = execRes.verdict;
            let tcPassed = false;
            let tcError = execRes.stderr || undefined;

            if (tcVerdict === Verdict.ACCEPTED) {
              const evalRes = evaluateTestcaseOutput(
                execRes.rawStdout,
                tc.expectedOutput,
                checkerConfig,
              );
              tcVerdict = evalRes.verdict;
              tcPassed = evalRes.passed;
              if (!tcPassed && !tcError) {
                tcError = evalRes.reason;
              }
            }

            if (tcPassed) {
              passedCount += 1;
              earnedWeight += tc.weight;
            } else if (overallVerdict === Verdict.ACCEPTED) {
              overallVerdict = tcVerdict;
              if (tcError) {
                errorMessage = sanitizeOutputForStorage(tcError);
              }
            }

            testcaseResults.push({
              id: tc.id,
              submissionId: payload.submissionId,
              tenantId: payload.tenantId,
              testcaseId: tc.id,
              isHidden: tc.isHidden,
              verdict: tcVerdict,
              passed: tcPassed,
              runtimeMs: execRes.runtimeMs,
              memoryKb: execRes.memoryKb,
              actualOutput: tc.isHidden ? undefined : execRes.stdout,
              expectedOutput: tc.isHidden
                ? undefined
                : sanitizeOutputForStorage(tc.expectedOutput),
              errorMessage: tcError
                ? sanitizeOutputForStorage(tcError)
                : undefined,
            });
          }
        }
      } finally {
        await workspace.cleanup();
      }
    }

    const totalCount = testCases.length;
    const score =
      totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;

    const persisted = await this.deps.repository.persistOutcomeIdempotently({
      submissionId: payload.submissionId,
      tenantId: payload.tenantId,
      queuedAt: ctx.submission.queuedAt,
      verdict: overallVerdict,
      score,
      passedCount,
      totalCount,
      runtimeMs: maxRuntimeMs,
      memoryKb: maxMemoryKb,
      compileOutput,
      errorMessage,
      testcaseResults,
      mode: payload.mode,
      userId: payload.userId,
      problemId: payload.problemId,
      problemVersionId: payload.problemVersionId,
      languageId: payload.languageId,
    });

    try {
      await this.deps.eventPublisher.publishStatus({
        submissionId: payload.submissionId,
        tenantId: payload.tenantId,
        userId: payload.userId,
        status: SubmissionStatus.COMPLETED,
        verdict: overallVerdict,
        executionTimeMs: maxRuntimeMs,
        memoryUsedKb: maxMemoryKb,
        errorMessage,
        updatedAt: persisted.completedAt,
      });
    } catch {
      // Realtime status notification is best-effort once the submission is persisted;
      // do not block durable growth outbox delivery if Redis pub/sub briefly drops.
    }

    const growthOutboxId =
      persisted.growthOutboxId ??
      buildGrowthOutboxId(payload.tenantId, payload.submissionId);
    const growthPayloadToPublish =
      persisted.pendingGrowthEvent ??
      (persisted.newlyFinalized && payload.mode === 'submit'
        ? {
            submissionId: payload.submissionId,
            tenantId: payload.tenantId,
            userId: payload.userId,
            problemId: payload.problemId,
            problemVersionId: payload.problemVersionId,
            verdict: overallVerdict,
            score,
            passedCount,
            totalCount,
            completedAt: persisted.completedAt,
            idempotencyKey: growthOutboxId,
            eventType: 'submission.completed' as const,
            language: payload.languageId,
          }
        : undefined);

    let growthEventEnqueued = false;
    if (growthPayloadToPublish) {
      await this.publishGrowthEventDurably(
        growthOutboxId,
        payload.tenantId,
        payload.submissionId,
        growthPayloadToPublish,
      );
      growthEventEnqueued = true;
    }

    return {
      submissionId: payload.submissionId,
      tenantId: payload.tenantId,
      status: SubmissionStatus.COMPLETED,
      verdict: overallVerdict,
      runtimeMs: maxRuntimeMs,
      memoryKb: maxMemoryKb,
      passedCount,
      totalCount,
      growthEventEnqueued,
    };
  }

  private async publishStage(
    payload: JudgeSubmissionJobPayload,
    status: SubmissionStatus,
  ): Promise<void> {
    await this.deps.eventPublisher.publishStatus({
      submissionId: payload.submissionId,
      tenantId: payload.tenantId,
      userId: payload.userId,
      status,
      updatedAt: new Date().toISOString(),
    });
  }
}

export interface JudgeWorkerHandle {
  workers: Array<Worker<JudgeSubmissionJobPayload, JudgeExecutionResult>>;
  growthQueue: Queue<GrowthEventJobPayload>;
  connection: Redis;
  close: () => Promise<void>;
}

export function createJudgeWorkers(): JudgeWorkerHandle {
  const config = getJudgeWorkerConfig();
  const connection = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
  });

  const sandbox: SandboxExecutor = config.mockSandbox
    ? new MockSandboxRunner()
    : new DockerSandboxRunner(config.dockerBin, config.maxOutputBytes);

  const repository = new FirestoreJudgeRepository(config.firebaseProjectId);
  const eventPublisher = new RedisSubmissionEventPublisher(connection);
  const growthQueue = new Queue<GrowthEventJobPayload>(
    QueueName.GROWTH_EVENTS,
    { connection },
  );
  const growthPublisher = new BullMqGrowthEventPublisher(growthQueue);
  const fairness = new FairnessCoordinator(config.perTenantMaxConcurrent);

  const processor = new JudgeProcessor({
    repository,
    sandbox,
    eventPublisher,
    growthPublisher,
    fairness,
    config,
  });

  const runWorker = new Worker<JudgeSubmissionJobPayload, JudgeExecutionResult>(
    QueueName.JUDGE_RUN,
    (job, token) => processor.process(job, 1, token),
    {
      connection,
      concurrency: config.runConcurrency,
    },
  );

  const submitWorker = new Worker<
    JudgeSubmissionJobPayload,
    JudgeExecutionResult
  >(
    QueueName.JUDGE_SUBMIT,
    (job, token) => processor.process(job, 2, token),
    {
      connection,
      concurrency: config.submitConcurrency,
    },
  );

  // T4 compatibility queue: honors job.data.priority / mode (run=1, submit=2)
  const submissionsWorker = new Worker<
    JudgeSubmissionJobPayload,
    JudgeExecutionResult
  >(
    QueueName.JUDGE_SUBMISSIONS,
    (job, token) => processor.process(job, undefined, token),
    {
      connection,
      concurrency: config.concurrency,
    },
  );

  const workers = [runWorker, submitWorker, submissionsWorker];

  let outboxRelayInFlight = false;
  let outboxRelayTimer: ReturnType<typeof setInterval> | null = null;
  if (config.outboxRelayIntervalMs > 0) {
    outboxRelayTimer = setInterval(() => {
      if (outboxRelayInFlight) {
        return;
      }
      outboxRelayInFlight = true;
      void repository
        .relayPendingGrowthOutbox(growthPublisher)
        .catch(() => undefined)
        .finally(() => {
          outboxRelayInFlight = false;
        });
    }, config.outboxRelayIntervalMs);
    outboxRelayTimer.unref();
  }

  return {
    workers,
    growthQueue,
    connection,
    close: async () => {
      if (outboxRelayTimer) {
        clearInterval(outboxRelayTimer);
        outboxRelayTimer = null;
      }
      await Promise.all(workers.map((w) => w.close()));
      await growthQueue.close();
      if (connection.status !== 'end') {
        await connection.quit();
      }
    },
  };
}
