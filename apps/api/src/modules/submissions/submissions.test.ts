import {
  AccountStatus,
  ProblemStatus,
  ProblemVisibility,
  QueueName,
  Role,
  SubmissionStatus,
  Verdict,
} from '@fun-code/contracts';
import {
  BadRequestException,
  type CallHandler,
  ConflictException,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type * as admin from 'firebase-admin';
import { from, lastValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TenantIsolationError } from '../../common/firestore/firestore.errors';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import {
  IDEMPOTENCY_OPTIONS_KEY,
  IdempotencyInterceptor,
} from '../../common/interceptors/idempotency.interceptor';
import type { RedisService } from '../../common/redis/redis.service';
import type {
  AppRequest,
  VerifiedAuthContext,
} from '../../common/types/request-context';
import type { QueueService } from '../../queue/queue.service';
import type { RealtimeGateway } from '../../realtime/realtime.gateway';
import type { AuditLogService } from '../platform-ops/audit-log.service';
import type { UsageMeteringService } from '../platform-ops/usage-metering.service';
import { RuntimeRegistryService } from '../runtime-registry/runtime-registry.service';
import type { TenantQuotaService } from '../tenants/tenant-quota.service';
import { SubmissionQueueService } from './submission-queue.service';
import { SubmissionsController } from './submissions.controller';
import { SubmissionsRepository } from './submissions.repository';
import { SubmissionsService } from './submissions.service';

class InMemorySubmissionStore {
  public readonly docs = new Map<string, Map<string, Record<string, unknown>>>();
  private seq = 0;

  seed(col: string, id: string, data: Record<string, unknown>): void {
    let map = this.docs.get(col);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      this.docs.set(col, map);
    }
    map.set(id, { ...data });
  }

  createFirestoreService(): FirestoreService {
    const getMap = (col: string): Map<string, Record<string, unknown>> => {
      let map = this.docs.get(col);
      if (!map) {
        map = new Map<string, Record<string, unknown>>();
        this.docs.set(col, map);
      }
      return map;
    };

    const resolveTimestamps = (
      input: Record<string, unknown>,
    ): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) {
        if (v === '__SERVER_TS__') {
          this.seq += 1;
          out[k] = new Date(1_765_900_000_000 + this.seq * 1000);
        } else {
          out[k] = v;
        }
      }
      return out;
    };

    const makeSnap = (
      id: string,
      data: Record<string, unknown> | undefined,
    ): admin.firestore.DocumentSnapshot =>
      ({
        id,
        exists: data !== undefined,
        data: () => (data ? { ...data } : undefined),
      }) as unknown as admin.firestore.DocumentSnapshot;

    const makeRef = (
      col: string,
      id: string,
    ): admin.firestore.DocumentReference => {
      const map = getMap(col);
      return {
        id,
        get: () => Promise.resolve(makeSnap(id, map.get(id))),
        set: (payload: Record<string, unknown>) => {
          map.set(id, resolveTimestamps(payload));
          return Promise.resolve();
        },
        update: (payload: Record<string, unknown>) => {
          const prev = map.get(id);
          if (!prev) return Promise.reject(new Error('Not found'));
          map.set(id, { ...prev, ...resolveTimestamps(payload) });
          return Promise.resolve();
        },
      } as unknown as admin.firestore.DocumentReference;
    };

    interface QState {
      col: string;
      wheres: Array<{ field: string; value: unknown }>;
      limit?: number;
    }

    const buildQuery = (state: QState): admin.firestore.Query =>
      ({
        where: (field: string, _op: string, value: unknown) =>
          buildQuery({
            ...state,
            wheres: [...state.wheres, { field, value }],
          }),
        orderBy: () => buildQuery(state),
        limit: (n: number) => buildQuery({ ...state, limit: n }),
        get: () => {
          let entries = Array.from(getMap(state.col).entries()).map(
            ([id, data]) => ({ id, data }),
          );
          for (const w of state.wheres) {
            entries = entries.filter((e) => e.data[w.field] === w.value);
          }
          if (state.limit !== undefined) {
            entries = entries.slice(0, state.limit);
          }
          return Promise.resolve({
            docs: entries.map((e) => makeSnap(e.id, e.data)),
          });
        },
      }) as unknown as admin.firestore.Query;

    return {
      serverTimestamp: () => '__SERVER_TS__',
      normalizeTimestamp: (v: unknown) =>
        v instanceof Date
          ? v.toISOString()
          : typeof v === 'string'
            ? v
            : new Date().toISOString(),
      collection: (col: string) => ({
        get: () =>
          Promise.resolve({
            docs: Array.from(getMap(col).entries()).map(([id, data]) =>
              makeSnap(id, data),
            ),
          }),
        doc: (id?: string) => {
          const docId = id ?? `${col}-${getMap(col).size + 1}`;
          return makeRef(col, docId);
        },
        where: (field: string, _op: string, value: unknown) =>
          buildQuery({ col, wheres: [{ field, value }] }),
      }),
      runTransaction: async <T>(
        fn: (tx: admin.firestore.Transaction) => Promise<T>,
      ): Promise<T> => {
        const tx = {
          get: (ref: admin.firestore.DocumentReference) => ref.get(),
          update: (
            ref: admin.firestore.DocumentReference,
            data: Record<string, unknown>,
          ) => {
            void ref.update(data);
            return tx;
          },
        } as unknown as admin.firestore.Transaction;
        return fn(tx);
      },
    } as unknown as FirestoreService;
  }
}

const STUDENT_A: VerifiedAuthContext = {
  uid: 'student-a',
  email: 'a@college.edu',
  displayName: 'Student A',
  accountStatus: AccountStatus.ACTIVE,
};

const STUDENT_B: VerifiedAuthContext = {
  uid: 'student-b',
  email: 'b@college.edu',
  displayName: 'Student B',
  accountStatus: AccountStatus.ACTIVE,
};

describe('Submissions & BullMQ Queue Integration', () => {
  function setupHarness() {
    const store = new InMemorySubmissionStore();
    store.seed('problems', 'prob-1', {
      tenantId: 'tenant-1',
      status: ProblemStatus.PUBLISHED,
      visibility: ProblemVisibility.TENANT,
      isPublic: false,
    });
    store.seed('problems', 'prob-other-tenant', {
      tenantId: 'tenant-2',
      status: ProblemStatus.DRAFT,
      visibility: ProblemVisibility.PRIVATE,
      isPublic: false,
    });
    store.seed('problemVersions', 'pv-1', {
      tenantId: 'tenant-1',
      problemId: 'prob-1',
      supportedLanguages: ['python-3.12', 'node-22'],
      timeLimitMs: 1500,
      memoryLimitMb: 128,
    });
    store.seed('problemVersions', 'pv-other', {
      tenantId: 'tenant-2',
      problemId: 'prob-other-tenant',
      supportedLanguages: ['python-3.12'],
      timeLimitMs: 1500,
      memoryLimitMb: 128,
    });

    const firestore = store.createFirestoreService();
    const auditRecordMock = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const auditLogService = {
      record: auditRecordMock,
    } as unknown as AuditLogService;

    const runtimeRegistry = new RuntimeRegistryService(
      firestore,
      auditLogService,
    );

    const bullJobs = new Map<
      string,
      {
        id: string;
        data: unknown;
        opts: unknown;
        state: string;
        attemptsMade: number;
        failedReason?: string;
        retry: () => Promise<void>;
        remove: () => Promise<void>;
        getState: () => Promise<string>;
      }
    >();

    const addMock = vi.fn(
      (_name: string, data: unknown, opts: { jobId: string }) => {
        const job = {
          id: opts.jobId,
          data,
          opts,
          state: 'waiting',
          attemptsMade: 0,
          retry: vi.fn(() => {
            job.state = 'waiting';
            return Promise.resolve();
          }),
          remove: vi.fn(() => {
            bullJobs.delete(opts.jobId);
            return Promise.resolve();
          }),
          getState: () => Promise.resolve(job.state),
        };
        bullJobs.set(opts.jobId, job);
        return Promise.resolve(job);
      },
    );

    const getJobMock = vi.fn((jobId: string) =>
      Promise.resolve(bullJobs.get(jobId) ?? null),
    );

    const queueService = {
      judgeQueue: {
        add: addMock,
        getJob: getJobMock,
      },
    } as unknown as QueueService;

    const submissionQueue = new SubmissionQueueService(queueService);
    const repo = new SubmissionsRepository(firestore);

    const assertWithinQuotaMock = vi.fn().mockResolvedValue(undefined);
    const quotaService = {
      assertWithinQuota: assertWithinQuotaMock,
    } as unknown as TenantQuotaService;

    const recordUsageMock = vi.fn().mockResolvedValue({ deduplicated: false });
    const meteringService = {
      recordUsage: recordUsageMock,
    } as unknown as UsageMeteringService;

    const emitSubmissionUpdateMock = vi.fn();
    const gateway = {
      emitSubmissionUpdate: emitSubmissionUpdateMock,
    } as unknown as RealtimeGateway;

    const service = new SubmissionsService(
      repo,
      runtimeRegistry,
      submissionQueue,
      quotaService,
      meteringService,
      auditLogService,
      gateway,
      firestore,
    );

    return {
      store,
      service,
      repo,
      runtimeRegistry,
      submissionQueue,
      bullJobs,
      addMock,
      assertWithinQuotaMock,
      recordUsageMock,
      emitSubmissionUpdateMock,
      auditRecordMock,
    };
  }

  it('creates tenant-scoped submission, resolves server runtime, enqueues BullMQ job with retry options, and emits QUEUED event', async () => {
    const h = setupHarness();

    const result = await h.service.createSubmission(
      'tenant-1',
      STUDENT_A,
      {
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        languageId: 'python-3.12',
        sourceCode: 'print(42)',
      },
      { requestId: 'req-sub-1' },
    );

    expect(result.submission.tenantId).toBe('tenant-1');
    expect(result.submission.userId).toBe('student-a');
    expect(result.submission.status).toBe(SubmissionStatus.QUEUED);
    expect(result.jobId).toBe(`judge-tenant-1-${result.submission.id}`);

    expect(h.assertWithinQuotaMock).toHaveBeenCalledWith(
      'tenant-1',
      'submissions',
      1,
    );
    expect(h.recordUsageMock).toHaveBeenCalledTimes(1);
    expect(h.addMock).toHaveBeenCalledWith(
      'execute-submission',
      expect.objectContaining({
        submissionId: result.submission.id,
        tenantId: 'tenant-1',
        languageId: 'python-3.12',
        timeLimitMs: 1500,
        memoryLimitMb: 128,
        runtime: expect.objectContaining({
          dockerImage: 'python:3.12-alpine',
          runCmd: 'python3 main.py',
        }) as unknown,
      }),
      expect.objectContaining({
        jobId: `judge-tenant-1-${result.submission.id}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );

    expect(h.emitSubmissionUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        submissionId: result.submission.id,
        tenantId: 'tenant-1',
        userId: 'student-a',
        status: SubmissionStatus.QUEUED,
      }),
    );
  });

  it('prevents duplicate submissions via IdempotencyInterceptor and handles queue/runtime/quota failures', async () => {
    const h = setupHarness();
    const controller = new SubmissionsController(h.service);

    const idemStore = new Map<string, string>();
    const redisMock = {
      get: vi.fn((key: string) =>
        Promise.resolve({ value: idemStore.get(key) ?? null, available: true }),
      ),
      setNx: vi.fn((key: string, value: string) => {
        if (idemStore.has(key)) {
          return Promise.resolve({ acquired: false, available: true });
        }
        idemStore.set(key, value);
        return Promise.resolve({ acquired: true, available: true });
      }),
      setEx: vi.fn((key: string, value: string) => {
        idemStore.set(key, value);
        return Promise.resolve(true);
      }),
      del: vi.fn((key: string) => {
        idemStore.delete(key);
        return Promise.resolve();
      }),
    } as unknown as RedisService;

    const reflector = {
      getAllAndOverride: vi.fn((key: string) =>
        key === IDEMPOTENCY_OPTIONS_KEY ? { required: true } : undefined,
      ),
    } as unknown as Reflector;

    const interceptor = new IdempotencyInterceptor(reflector, redisMock);
    const body = {
      problemId: 'prob-1',
      problemVersionId: 'pv-1',
      languageId: 'python-3.12',
      sourceCode: 'print(123)',
    };

    const makeCtx = (headers: Record<string, string>, payload: unknown) => {
      const responseHeaders: Record<string, string> = {};
      const req = {
        method: 'POST',
        ip: '127.0.0.1',
        baseUrl: '/api/v1',
        path: '/submissions',
        params: {},
        body: payload,
        requestId: 'req-dup-1',
        auth: STUDENT_A,
        tenantContext: {
          tenantId: 'tenant-1',
          role: Role.STUDENT,
          isEmergencyAccess: false,
        },
        header: (n: string) => headers[n.toLowerCase()],
      } as unknown as AppRequest;

      const res = {
        statusCode: 201,
        setHeader: (k: string, v: string) => {
          responseHeaders[k] = v;
        },
        status: () => res,
      };

      const ctx = {
        getType: () => 'http',
        getHandler: () => () => undefined,
        getClass: () => SubmissionsController,
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: () => res,
        }),
      } as unknown as ExecutionContext;

      return { req, ctx, responseHeaders };
    };

    // Missing Idempotency-Key rejected
    const noKey = makeCtx({}, body);
    expect(() =>
      interceptor.intercept(noKey.ctx, {
        handle: () => of(null),
      }),
    ).toThrow(BadRequestException);

    // First POST creates 1 submission
    const first = makeCtx({ 'idempotency-key': 'sub-key-1' }, body);
    const firstHandler: CallHandler = {
      handle: () => from(controller.createSubmission(first.req, body)),
    };
    const firstResult = (await lastValueFrom(
      interceptor.intercept(first.ctx, firstHandler),
    )) as { submission: { id: string } };
    expect(h.addMock).toHaveBeenCalledTimes(1);

    // Duplicate POST with same Idempotency-Key replays cached result without re-enqueueing
    const second = makeCtx({ 'idempotency-key': 'sub-key-1' }, body);
    const replayResult = (await lastValueFrom(
      interceptor.intercept(second.ctx, firstHandler),
    )) as { submission: { id: string } };
    expect(replayResult.submission.id).toBe(firstResult.submission.id);
    expect(second.responseHeaders['X-Idempotent-Replay']).toBe('true');
    expect(h.addMock).toHaveBeenCalledTimes(1);

    // Same key with different payload throws ConflictException
    const conflict = makeCtx(
      { 'idempotency-key': 'sub-key-1' },
      { ...body, sourceCode: 'print(999)' },
    );
    await expect(
      lastValueFrom(interceptor.intercept(conflict.ctx, firstHandler)),
    ).rejects.toThrow(ConflictException);

    // Disabled runtime rejected
    await h.runtimeRegistry.updateRuntimeStatus(
      'python-3.12',
      {
        uid: 'admin-1',
        email: 'admin@funcode.dev',
        displayName: 'Admin',
        accountStatus: AccountStatus.ACTIVE,
        globalRole: Role.PLATFORM_ADMIN,
      },
      { enabled: false },
    );
    await expect(
      h.service.createSubmission('tenant-1', STUDENT_A, body),
    ).rejects.toThrow(BadRequestException);

    // Re-enable runtime, then test quota exceeded
    await h.runtimeRegistry.updateRuntimeStatus(
      'python-3.12',
      {
        uid: 'admin-1',
        email: 'admin@funcode.dev',
        displayName: 'Admin',
        accountStatus: AccountStatus.ACTIVE,
        globalRole: Role.PLATFORM_ADMIN,
      },
      { enabled: true },
    );
    h.assertWithinQuotaMock.mockRejectedValueOnce(
      new HttpException({ code: 'TENANT_QUOTA_EXCEEDED' }, HttpStatus.TOO_MANY_REQUESTS),
    );
    await expect(
      h.service.createSubmission('tenant-1', STUDENT_A, body),
    ).rejects.toThrow(HttpException);

    // Cross-tenant problem rejected
    await expect(
      h.service.createSubmission('tenant-1', STUDENT_A, {
        ...body,
        problemId: 'prob-other-tenant',
        problemVersionId: 'pv-other',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Queue failure marks submission SYSTEM_ERROR + COMPLETED and emits failure update
    h.addMock.mockRejectedValueOnce(new Error('Redis ECONNREFUSED'));
    await expect(
      h.service.createSubmission('tenant-1', STUDENT_A, body),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(h.emitSubmissionUpdateMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.SYSTEM_ERROR,
        errorMessage: 'Submission queue unavailable',
      }),
    );
  });

  it('enforces authorization, tenant isolation, status transitions, and job retries', async () => {
    const h = setupHarness();

    const { submission, jobId } = await h.service.createSubmission(
      'tenant-1',
      STUDENT_A,
      {
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        languageId: 'node-22',
        sourceCode: 'console.log(1)',
      },
    );

    // Another student cannot read Student A's submission
    await expect(
      h.service.getSubmission(
        'tenant-1',
        STUDENT_B,
        Role.STUDENT,
        submission.id,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Cross-tenant read blocked by BaseRepository
    await expect(
      h.service.getSubmission(
        'tenant-2',
        STUDENT_A,
        Role.COLLEGE_ADMIN,
        submission.id,
      ),
    ).rejects.toThrow(TenantIsolationError);

    // Staff in same tenant can read
    const staffRead = await h.service.getSubmission(
      'tenant-1',
      STUDENT_B,
      Role.COLLEGE_ADMIN,
      submission.id,
    );
    expect(staffRead.id).toBe(submission.id);

    // Status update lifecycle: RUNNING -> COMPLETED (ACCEPTED)
    await h.service.applyStatusUpdate('tenant-1', submission.id, {
      status: SubmissionStatus.RUNNING,
    });
    expect(h.emitSubmissionUpdateMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: SubmissionStatus.RUNNING,
      }),
    );

    // Cannot retry while not failed
    await expect(
      h.service.retrySubmission(
        'tenant-1',
        STUDENT_A,
        Role.STUDENT,
        submission.id,
      ),
    ).rejects.toThrow(BadRequestException);

    // Mark job as failed + SYSTEM_ERROR and retry
    const job = h.bullJobs.get(jobId);
    expect(job).toBeDefined();
    if (job) {
      job.state = 'failed';
    }
    await h.service.applyStatusUpdate('tenant-1', submission.id, {
      status: SubmissionStatus.COMPLETED,
      verdict: Verdict.SYSTEM_ERROR,
      errorMessage: 'Container startup timeout',
    });

    const retried = await h.service.retrySubmission(
      'tenant-1',
      STUDENT_A,
      Role.STUDENT,
      submission.id,
      { requestId: 'req-retry-1' },
    );

    expect(retried.submission.status).toBe(SubmissionStatus.QUEUED);
    expect(retried.jobId).toBe(jobId);
    expect(h.auditRecordMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SUBMISSION_RETRIED',
        targetId: submission.id,
      }),
    );
    expect(QueueName.JUDGE_SUBMISSIONS).toBe('judge-submissions');
  });
});
