import {
  CheckerType,
  type GrowthEventJobPayload,
  type JudgeSubmissionJobPayload,
  QueueName,
  SubmissionStatus,
  type SubmissionStatusEventPayload,
  Verdict,
} from '@fun-code/contracts';
import { growthEventJobSchema } from '@fun-code/validation';
import { DelayedError, type Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { getJudgeWorkerConfig } from './config.js';
import { MockSandboxRunner } from './sandbox/mock-runner.js';
import type { SandboxExecutor } from './sandbox/sandbox.types.js';
import { FairnessCoordinator } from './services/fairness-coordinator.js';
import {
  FirestoreJudgeRepository,
  type JudgeExecutionContext,
  type JudgeRepository,
  type PersistSubmissionOutcomeInput,
} from './services/firestore-judge.repository.js';
import { BullMqGrowthEventPublisher } from './services/growth-events.publisher.js';
import { RedisSubmissionEventPublisher } from './services/redis-events.publisher.js';
import { JudgeProcessor } from './worker.js';

function makeJobPayload(
  overrides: Partial<JudgeSubmissionJobPayload> = {},
): JudgeSubmissionJobPayload {
  return {
    submissionId: 'sub-1',
    tenantId: 'tenant-1',
    userId: 'user-1',
    problemId: 'prob-1',
    problemVersionId: 'pv-1',
    languageId: 'cpp-17',
    sourceCode: 'int main() { return 0; }',
    timeLimitMs: 2000,
    memoryLimitMb: 128,
    runtime: {
      dockerImage: 'gcc:13-alpine',
      compileCmd: 'g++ main.cpp -o main',
      runCmd: './main',
      cpuLimit: 0.5,
      memoryMb: 128,
      timeoutMs: 2000,
    },
    correlationId: 'corr-1',
    mode: 'submit',
    priority: 2,
    ...overrides,
  };
}

function makeBullJob(
  data: JudgeSubmissionJobPayload,
  overrides: { attemptsMade?: number; maxAttempts?: number } = {},
): Job<JudgeSubmissionJobPayload> {
  return {
    id: `judge-${data.tenantId}-${data.submissionId}`,
    data,
    attemptsMade: overrides.attemptsMade ?? 0,
    opts: { attempts: overrides.maxAttempts ?? 3 },
    moveToDelayed: vi.fn().mockResolvedValue(undefined),
  } as unknown as Job<JudgeSubmissionJobPayload>;
}

describe('JudgeProcessor lifecycle, idempotency, fairness & growthEvents', () => {
  it('publishes DISPATCHED -> COMPILING -> RUNNING -> TESTING -> COMPLETED, persists results, and enqueues growthEvents once', async () => {
    const context: JudgeExecutionContext = {
      submission: {
        id: 'sub-1',
        tenantId: 'tenant-1',
        userId: 'user-1',
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        languageId: 'cpp-17',
        sourceCode: 'int main() {}',
        status: SubmissionStatus.QUEUED,
        score: 0,
        passedTestCount: 0,
        totalTestCount: 0,
        queuedAt: '2026-12-17T00:00:00.000Z',
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
      },
      problemVersion: {
        id: 'pv-1',
        tenantId: 'tenant-1',
        problemId: 'prob-1',
        versionNumber: 1,
        statementMarkdown: 'Echo input',
        inputFormat: 'text',
        outputFormat: 'text',
        constraintsMarkdown: 'none',
        sampleTestCases: [{ input: '42', expectedOutput: '42' }],
        supportedLanguages: ['cpp-17'],
        starterCodeByLanguage: {},
        timeLimitMs: 2000,
        memoryLimitMb: 128,
        checkerConfig: { type: CheckerType.EXACT },
        createdBy: 'author-1',
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
      },
      testSuite: {
        id: 'ts-1',
        tenantId: 'tenant-1',
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        serverOnly: true,
        testCases: [
          {
            id: 'tc-1',
            input: '42',
            expectedOutput: '42',
            isHidden: false,
            weight: 50,
          },
          {
            id: 'tc-2',
            input: '99',
            expectedOutput: '99',
            isHidden: true,
            weight: 50,
          },
        ],
        totalWeight: 100,
        createdBy: 'author-1',
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
      },
    };

    let finalized = false;
    const persistedInputs: PersistSubmissionOutcomeInput[] = [];
    const repo: JudgeRepository = {
      loadExecutionContext: vi.fn().mockResolvedValue(context),
      persistOutcomeIdempotently: vi.fn((input: PersistSubmissionOutcomeInput) => {
        persistedInputs.push(input);
        if (finalized) {
          return Promise.resolve({
            newlyFinalized: false,
            completedAt: '2026-12-17T00:00:05.000Z',
          });
        }
        finalized = true;
        return Promise.resolve({
          newlyFinalized: true,
          completedAt: '2026-12-17T00:00:05.000Z',
        });
      }),
    };

    const publishedStatuses: SubmissionStatusEventPayload[] = [];
    const publishMock = vi.fn().mockResolvedValue(1);
    const redisEventPub = new RedisSubmissionEventPublisher({
      publish: publishMock,
    } as unknown as ConstructorParameters<
      typeof RedisSubmissionEventPublisher
    >[0]);

    const origPublish = redisEventPub.publishStatus.bind(redisEventPub);
    vi.spyOn(redisEventPub, 'publishStatus').mockImplementation((p) => {
      publishedStatuses.push(p);
      return origPublish(p);
    });

    const growthQueueAdd = vi.fn().mockResolvedValue({ id: 'growth-1' });
    const growthPub = new BullMqGrowthEventPublisher({
      add: growthQueueAdd,
    } as unknown as ConstructorParameters<
      typeof BullMqGrowthEventPublisher
    >[0]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sandbox: SandboxExecutor = new MockSandboxRunner();
    warnSpy.mockRestore();

    const processor = new JudgeProcessor({
      repository: repo,
      sandbox,
      eventPublisher: redisEventPub,
      growthPublisher: growthPub,
      fairness: new FairnessCoordinator(2),
      config: getJudgeWorkerConfig(),
    });

    const payload = makeJobPayload();
    const res1 = await processor.process(makeBullJob(payload));

    expect(res1.verdict).toBe(Verdict.ACCEPTED);
    expect(res1.passedCount).toBe(2);
    expect(res1.totalCount).toBe(2);
    expect(res1.growthEventEnqueued).toBe(true);

    expect(publishedStatuses.map((s) => s.status)).toEqual([
      SubmissionStatus.DISPATCHED,
      SubmissionStatus.COMPILING,
      SubmissionStatus.RUNNING,
      SubmissionStatus.TESTING,
      SubmissionStatus.COMPLETED,
    ]);
    expect(publishMock).toHaveBeenCalledTimes(5);

    // Hidden testcase output is redacted in persisted testcase results
    const hiddenResult = persistedInputs[0]?.testcaseResults.find(
      (r) => r.testcaseId === 'tc-2',
    );
    expect(hiddenResult?.actualOutput).toBeUndefined();
    expect(hiddenResult?.expectedOutput).toBeUndefined();

    expect(growthQueueAdd).toHaveBeenCalledTimes(1);
    expect(growthQueueAdd).toHaveBeenCalledWith(
      QueueName.GROWTH_EVENTS,
      expect.objectContaining<Partial<GrowthEventJobPayload>>({
        submissionId: 'sub-1',
        tenantId: 'tenant-1',
        verdict: Verdict.ACCEPTED,
      }),
      expect.objectContaining({
        jobId: 'growth-tenant-1-sub-1',
      }),
    );

    // Simulating a duplicate retry after completion: growthEvents must NOT duplicate
    const res2 = await processor.process(makeBullJob(payload));
    expect(res2.growthEventEnqueued).toBe(false);
    expect(growthQueueAdd).toHaveBeenCalledTimes(1);
  });

  it('enforces per-tenant fairness and priority 1 (judge-run) over priority 2 (judge-submit)', async () => {
    const fairness = new FairnessCoordinator(2);

    // Priority 1 acquires first slot
    expect(fairness.tryAcquire('tenant-a', 1)).toBe(true);
    // Priority 2 yields when tenant already has active priority-1 work
    expect(fairness.tryAcquire('tenant-a', 2)).toBe(false);
    // Another tenant is NOT starved by tenant-a
    expect(fairness.tryAcquire('tenant-b', 2)).toBe(true);

    // Release tenant-a slot; now tenant-a can acquire 2 slots up to limit
    fairness.release('tenant-a', 1);
    expect(fairness.tryAcquire('tenant-a', 2)).toBe(true);
    expect(fairness.tryAcquire('tenant-a', 2)).toBe(true);
    expect(fairness.tryAcquire('tenant-a', 2)).toBe(false);

    // Processor throws DelayedError via moveToDelayed when fairness cap reached
    const processor = new JudgeProcessor({
      repository: {} as JudgeRepository,
      sandbox: {} as SandboxExecutor,
      eventPublisher: { publishStatus: vi.fn() },
      growthPublisher: { enqueueGrowthEvent: vi.fn() },
      fairness,
      config: getJudgeWorkerConfig(),
    });

    const delayedJob = makeBullJob(
      makeJobPayload({ tenantId: 'tenant-a', submissionId: 'sub-excess' }),
    );
    await expect(
      processor.process(delayedJob, 2, 'lock-token-1'),
    ).rejects.toThrow(DelayedError);
  });

  it('publishes SYSTEM_ERROR on final retry failure and blocks MOCK_SANDBOX in production', async () => {
    const publishStatus = vi.fn().mockResolvedValue(undefined);
    const processor = new JudgeProcessor({
      repository: {
        loadExecutionContext: vi
          .fn()
          .mockRejectedValue(new Error('Firestore unavailable')),
        persistOutcomeIdempotently: vi.fn(),
      },
      sandbox: {} as SandboxExecutor,
      eventPublisher: { publishStatus },
      growthPublisher: { enqueueGrowthEvent: vi.fn() },
      fairness: new FairnessCoordinator(2),
      config: getJudgeWorkerConfig(),
    });

    // Non-final attempt (attempt 1 of 3) rethrows without emitting COMPLETED SYSTEM_ERROR
    await expect(
      processor.process(
        makeBullJob(makeJobPayload(), { attemptsMade: 0, maxAttempts: 3 }),
      ),
    ).rejects.toThrow('Firestore unavailable');
    expect(publishStatus).not.toHaveBeenCalled();

    // Final attempt (attempt 3 of 3) emits COMPLETED + SYSTEM_ERROR
    await expect(
      processor.process(
        makeBullJob(makeJobPayload(), { attemptsMade: 2, maxAttempts: 3 }),
      ),
    ).rejects.toThrow('Firestore unavailable');
    expect(publishStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.SYSTEM_ERROR,
      }),
    );

    const prevEnv = process.env['NODE_ENV'];
    const prevMock = process.env['MOCK_SANDBOX'];
    try {
      process.env['NODE_ENV'] = 'production';
      process.env['MOCK_SANDBOX'] = 'true';
      expect(() => getJudgeWorkerConfig()).toThrow();
    } finally {
      process.env['NODE_ENV'] = prevEnv;
      process.env['MOCK_SANDBOX'] = prevMock;
    }
  });

  it('persists testcase results idempotently in FirestoreJudgeRepository transaction', async () => {
    const written = new Map<string, Record<string, unknown>>();
    written.set('submissions/sub-99', {
      tenantId: 'tenant-1',
      status: SubmissionStatus.QUEUED,
      queuedAt: '2026-12-17T00:00:00.000Z',
    });

    const repo = new FirestoreJudgeRepository('fun-code-local');
    const mockDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          key: `${name}/${id}`,
          collection: (subCol: string) => ({
            doc: (subId: string) => ({
              key: `${name}/${id}/${subCol}/${subId}`,
            }),
          }),
        }),
      }),
      runTransaction: async <T>(
        fn: (tx: {
          get: (ref: { key: string }) => Promise<{
            exists: boolean;
            data: () => Record<string, unknown> | undefined;
          }>;
          set: (ref: { key: string }, data: Record<string, unknown>) => unknown;
          update: (
            ref: { key: string },
            data: Record<string, unknown>,
          ) => unknown;
        }) => Promise<T>,
      ): Promise<T> => {
        const tx = {
          get: (ref: { key: string }) =>
            Promise.resolve({
              exists: written.has(ref.key),
              data: () => written.get(ref.key),
            }),
          set: (ref: { key: string }, data: Record<string, unknown>) => {
            written.set(ref.key, data);
            return tx;
          },
          update: (ref: { key: string }, data: Record<string, unknown>) => {
            const prev = written.get(ref.key) ?? {};
            written.set(ref.key, { ...prev, ...data });
            return tx;
          },
        };
        return fn(tx);
      },
    };

    (repo as unknown as { db: unknown }).db = mockDb;

    const first = await repo.persistOutcomeIdempotently({
      submissionId: 'sub-99',
      tenantId: 'tenant-1',
      queuedAt: '2026-12-17T00:00:00.000Z',
      verdict: Verdict.ACCEPTED,
      score: 100,
      passedCount: 1,
      totalCount: 1,
      runtimeMs: 45,
      memoryKb: 4096,
      testcaseResults: [
        {
          id: 'tc-1',
          submissionId: 'sub-99',
          tenantId: 'tenant-1',
          testcaseId: 'tc-1',
          isHidden: false,
          verdict: Verdict.ACCEPTED,
          passed: true,
          runtimeMs: 45,
          memoryKb: 4096,
          actualOutput: '42',
          expectedOutput: '42',
        },
      ],
    });

    expect(first.newlyFinalized).toBe(true);
    expect(written.has('submissions/sub-99/results/tc-1')).toBe(true);
    expect(written.get('submissions/sub-99')?.['verdict']).toBe(
      Verdict.ACCEPTED,
    );
    expect(written.get('submissions/sub-99')?.['runtimeMs']).toBe(45);
    expect(written.get('submissions/sub-99')?.['passedCount']).toBe(1);

    const second = await repo.persistOutcomeIdempotently({
      submissionId: 'sub-99',
      tenantId: 'tenant-1',
      queuedAt: '2026-12-17T00:00:00.000Z',
      verdict: Verdict.ACCEPTED,
      score: 100,
      passedCount: 1,
      totalCount: 1,
      runtimeMs: 45,
      memoryKb: 4096,
      testcaseResults: [],
    });

    expect(second.newlyFinalized).toBe(false);
  }, 15_000);

  it('always calls workspace cleanup in finally after compile failure, compile exception, and execute exception', async () => {
    const cleanupSpy = vi.fn().mockResolvedValue(undefined);
    const makeContext = (): JudgeExecutionContext => ({
      submission: {
        id: 'sub-cleanup',
        tenantId: 'tenant-1',
        userId: 'user-1',
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        languageId: 'cpp-17',
        sourceCode: 'int main() {}',
        status: SubmissionStatus.QUEUED,
        score: 0,
        passedTestCount: 0,
        totalTestCount: 0,
        queuedAt: '2026-12-18T00:00:00.000Z',
        createdAt: '2026-12-18T00:00:00.000Z',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
      problemVersion: {
        id: 'pv-1',
        tenantId: 'tenant-1',
        problemId: 'prob-1',
        versionNumber: 1,
        statementMarkdown: 'Echo',
        inputFormat: 'text',
        outputFormat: 'text',
        constraintsMarkdown: 'none',
        sampleTestCases: [{ input: '1', expectedOutput: '1' }],
        supportedLanguages: ['cpp-17'],
        starterCodeByLanguage: {},
        timeLimitMs: 2000,
        memoryLimitMb: 128,
        checkerConfig: { type: CheckerType.EXACT },
        createdBy: 'author-1',
        createdAt: '2026-12-18T00:00:00.000Z',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
      testSuite: {
        id: 'ts-1',
        tenantId: 'tenant-1',
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        serverOnly: true,
        testCases: [
          {
            id: 'tc-1',
            input: '1',
            expectedOutput: '1',
            isHidden: false,
            weight: 100,
          },
        ],
        totalWeight: 100,
        createdBy: 'author-1',
        createdAt: '2026-12-18T00:00:00.000Z',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
    });

    const compileMock = vi.fn();
    const executeMock = vi.fn();
    const sandbox: SandboxExecutor = {
      createIsolatedWorkspace: vi.fn().mockResolvedValue({
        workDir: '/tmp/funcode-cleanup-test',
        sourceFileName: 'main.cpp',
        cleanup: cleanupSpy,
      }),
      compile: compileMock,
      execute: executeMock,
      executeSqlReadOnly: vi.fn(),
    };

    const processor = new JudgeProcessor({
      repository: {
        loadExecutionContext: vi.fn().mockResolvedValue(makeContext()),
        persistOutcomeIdempotently: vi.fn().mockResolvedValue({
          newlyFinalized: false,
          completedAt: '2026-12-18T00:00:01.000Z',
        }),
      },
      sandbox,
      eventPublisher: { publishStatus: vi.fn().mockResolvedValue(undefined) },
      growthPublisher: { enqueueGrowthEvent: vi.fn() },
      fairness: new FairnessCoordinator(4),
      config: getJudgeWorkerConfig(),
    });

    // 1. Compile returns COMPILE_ERROR -> cleanup still runs
    compileMock.mockResolvedValueOnce({
      exitCode: 1,
      stdout: '',
      stderr: 'error: missing semicolon',
      rawStdout: '',
      rawStderr: 'error: missing semicolon',
      timedOut: false,
      oomKilled: false,
      oomStatus: 'confirmed_not_oom',
      outputLimitExceeded: false,
      runtimeMs: 15,
      memoryKb: 0,
      verdict: Verdict.COMPILE_ERROR,
    });
    const compileFailRes = await processor.process(makeBullJob(makeJobPayload()));
    expect(compileFailRes.verdict).toBe(Verdict.COMPILE_ERROR);
    expect(cleanupSpy).toHaveBeenCalledTimes(1);

    // 2. Compile throws exception -> cleanup still runs in finally
    compileMock.mockRejectedValueOnce(new Error('Docker daemon vanished'));
    await expect(processor.process(makeBullJob(makeJobPayload()))).rejects.toThrow(
      'Docker daemon vanished',
    );
    expect(cleanupSpy).toHaveBeenCalledTimes(2);

    // 3. Compile succeeds, execute throws exception -> cleanup still runs in finally
    compileMock.mockResolvedValueOnce({
      exitCode: 0,
      stdout: '',
      stderr: '',
      rawStdout: '',
      rawStderr: '',
      timedOut: false,
      oomKilled: false,
      oomStatus: 'not_checked',
      outputLimitExceeded: false,
      runtimeMs: 10,
      memoryKb: 0,
      verdict: Verdict.ACCEPTED,
    });
    executeMock.mockRejectedValueOnce(new Error('Container spawn aborted'));
    await expect(processor.process(makeBullJob(makeJobPayload()))).rejects.toThrow(
      'Container spawn aborted',
    );
    expect(cleanupSpy).toHaveBeenCalledTimes(3);
  });

  it('publishes validated QueueName.GROWTH_EVENTS payload only for qualifying submit mode and rejects invalid payloads', async () => {
    const context: JudgeExecutionContext = {
      submission: {
        id: 'sub-qual-1',
        tenantId: 'tenant-1',
        userId: 'user-1',
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        languageId: 'python-3',
        sourceCode: 'print(input())',
        status: SubmissionStatus.QUEUED,
        score: 0,
        passedTestCount: 0,
        totalTestCount: 0,
        queuedAt: '2026-12-21T10:00:00.000Z',
        createdAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
      },
      problemVersion: {
        id: 'pv-1',
        tenantId: 'tenant-1',
        problemId: 'prob-1',
        versionNumber: 1,
        statementMarkdown: 'Echo',
        inputFormat: 'text',
        outputFormat: 'text',
        constraintsMarkdown: 'none',
        sampleTestCases: [{ input: '7', expectedOutput: '7' }],
        supportedLanguages: ['python-3'],
        starterCodeByLanguage: {},
        timeLimitMs: 2000,
        memoryLimitMb: 128,
        checkerConfig: { type: CheckerType.EXACT },
        createdBy: 'author-1',
        createdAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
      },
      testSuite: {
        id: 'ts-1',
        tenantId: 'tenant-1',
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        serverOnly: true,
        testCases: [
          {
            id: 'tc-1',
            input: '7',
            expectedOutput: '7',
            isHidden: false,
            weight: 100,
          },
        ],
        createdBy: 'author-1',
        createdAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
        totalWeight: 100,
      },
    };

    const repository: JudgeRepository = {
      loadExecutionContext: vi.fn().mockResolvedValue(context),
      persistOutcomeIdempotently: vi
        .fn()
        .mockResolvedValue({
          newlyFinalized: true,
          completedAt: '2026-12-21T10:00:02.000Z',
        }),
    };
    const sandbox: SandboxExecutor = {
      createIsolatedWorkspace: vi.fn().mockResolvedValue({
        workDir: '/tmp/w-qual',
        cleanup: vi.fn().mockResolvedValue(undefined),
      }),
      compile: vi.fn(),
      execute: vi.fn().mockResolvedValue({
        exitCode: 0,
        stdout: '7',
        stderr: '',
        rawStdout: '7',
        rawStderr: '',
        timedOut: false,
        oomKilled: false,
        oomStatus: 'confirmed_not_oom',
        outputLimitExceeded: false,
        runtimeMs: 12,
        memoryKb: 1024,
        verdict: Verdict.ACCEPTED,
      }),
      executeSqlReadOnly: vi.fn(),
    };

    const queuedJobs: Array<{
      name: string;
      data: GrowthEventJobPayload;
      jobId?: string;
    }> = [];
    const seenJobIds = new Set<string>();
    const growthQueueMock = {
      add: vi.fn(
        (
          name: string,
          data: GrowthEventJobPayload,
          opts?: { jobId?: string },
        ) => {
          if (opts?.jobId && seenJobIds.has(opts.jobId)) {
            return Promise.resolve({ id: opts.jobId });
          }
          if (opts?.jobId) {
            seenJobIds.add(opts.jobId);
          }
          queuedJobs.push({ name, data, jobId: opts?.jobId });
          return Promise.resolve({ id: opts?.jobId ?? 'generated' });
        },
      ),
    };

    const growthPublisher = new BullMqGrowthEventPublisher(
      growthQueueMock as unknown as ConstructorParameters<
        typeof BullMqGrowthEventPublisher
      >[0],
    );

    const processor = new JudgeProcessor({
      repository,
      sandbox,
      eventPublisher: { publishStatus: vi.fn().mockResolvedValue(undefined) },
      growthPublisher,
      fairness: new FairnessCoordinator(4),
      config: getJudgeWorkerConfig(),
    });

    // Scratch run ('mode: run') completes without publishing a growth event
    const runRes = await processor.process(
      makeBullJob(
        makeJobPayload({
          submissionId: 'sub-run-only',
          mode: 'run',
          priority: 1,
          languageId: 'python-3',
          runtime: {
            dockerImage: 'python:3.12-alpine',
            compileCmd: null,
            runCmd: 'python3 main.py',
            cpuLimit: 0.5,
            memoryMb: 128,
            timeoutMs: 2000,
          },
        }),
      ),
      1,
    );
    expect(runRes.growthEventEnqueued).toBe(false);
    expect(queuedJobs).toHaveLength(0);

    // Qualifying 'submit' submission publishes validated QueueName.GROWTH_EVENTS payload
    const submitRes = await processor.process(
      makeBullJob(
        makeJobPayload({
          submissionId: 'sub-qual-1',
          mode: 'submit',
          priority: 2,
          languageId: 'python-3',
          runtime: {
            dockerImage: 'python:3.12-alpine',
            compileCmd: null,
            runCmd: 'python3 main.py',
            cpuLimit: 0.5,
            memoryMb: 128,
            timeoutMs: 2000,
          },
        }),
      ),
      2,
    );
    expect(submitRes.growthEventEnqueued).toBe(true);
    expect(queuedJobs).toHaveLength(1);
    expect(queuedJobs[0]?.name).toBe(QueueName.GROWTH_EVENTS);
    expect(queuedJobs[0]?.jobId).toBe('growth-tenant-1-sub-qual-1');
    const parsed = growthEventJobSchema.parse(queuedJobs[0]?.data);
    expect(parsed).toMatchObject({
      submissionId: 'sub-qual-1',
      tenantId: 'tenant-1',
      userId: 'user-1',
      problemId: 'prob-1',
      problemVersionId: 'pv-1',
      verdict: Verdict.ACCEPTED,
      score: 100,
      passedCount: 1,
      totalCount: 1,
      completedAt: '2026-12-21T10:00:02.000Z',
      idempotencyKey: 'growth-tenant-1-sub-qual-1',
      eventType: 'submission.completed',
      language: 'python-3',
    });

    // Producer-side validation rejects malformed growth event payloads immediately
    await expect(
      growthPublisher.enqueueGrowthEvent({
        ...parsed,
        tenantId: '',
      }),
    ).rejects.toThrow();
  });
});
