import {
  AccountStatus,
  BackgroundJobType,
  DifficultyLevel,
  QueueName,
  Role,
  TenantStatus,
  Verdict,
} from '@fun-code/contracts';
import { growthEventJobSchema } from '@fun-code/validation';
import type { Job, WorkerOptions } from 'bullmq';
import * as admin from 'firebase-admin';
import type { Redis } from 'ioredis';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const constructedWorkers: Array<{
  queueName: string;
  processor: (job: Job<unknown>) => Promise<unknown>;
  opts: WorkerOptions;
  handlers: Map<string, (...args: unknown[]) => void>;
  close: ReturnType<typeof vi.fn>;
}> = [];

const queueCloseMock = vi.fn().mockResolvedValue(undefined);
const queueAddMock = vi.fn().mockResolvedValue({ id: 'enqueued-1' });
const sendMailMock = vi.fn().mockResolvedValue({ messageId: 'smtp-msg-1' });
const transportCloseMock = vi.fn();

vi.mock('bullmq', () => {
  class MockWorker {
    public readonly handlers = new Map<string, (...args: unknown[]) => void>();
    public readonly close = vi.fn().mockResolvedValue(undefined);
    constructor(
      public readonly queueName: string,
      public readonly processor: (job: Job<unknown>) => Promise<unknown>,
      public readonly opts: WorkerOptions,
    ) {
      constructedWorkers.push({
        queueName,
        processor,
        opts,
        handlers: this.handlers,
        close: this.close,
      });
    }
    on(event: string, cb: (...args: unknown[]) => void): this {
      this.handlers.set(event, cb);
      return this;
    }
  }

  class MockQueue {
    public readonly close = queueCloseMock;
    public readonly add = queueAddMock;
    constructor(
      public readonly name: string,
      public readonly opts: unknown,
    ) { }
  }

  return { Worker: MockWorker, Queue: MockQueue };
});

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: sendMailMock,
      close: transportCloseMock,
    })),
  },
}));

import { getBackgroundWorkerConfig } from './config.js';
import { processAnalyticsAggregateJob } from './processors/analytics-aggregates.processor.js';
import {
  CertificateRenderInFlightError,
  CertificateRenderLockLostError,
  processCertificatePdfJob,
} from './processors/certificates-pdf.processor.js';
import {
  EmailDeliveryInFlightError,
  EmailDeliveryLeaseLostError,
  processEmailNotificationJob,
} from './processors/email-notifications.processor.js';
import { processRosterImportJob } from './processors/roster-imports.processor.js';
import {
  AlertLeaseLostError,
  buildUsageAlertId,
  buildUsageAlertJobId,
  processUsageMeteringJob,
  relayPendingUsageOutbox,
} from './processors/usage-metering.processor.js';
import type {
  BackgroundEmailAdapter,
  BackgroundStorageAdapter,
  PutStorageObjectInput,
} from './services/adapters.js';
import {
  ConsoleBackgroundEmailAdapter,
  createBackgroundStorageAdapter,
  FirebaseBackgroundStorageAdapter,
  SmtpBackgroundEmailAdapter,
} from './services/adapters.js';
import { DeadLetterService } from './services/dead-letter.service.js';
import { sanitizeErrorMessage } from './services/error-sanitizer.js';
import {
  FirebaseNotConfiguredError,
  initializeBackgroundFirebaseApp,
} from './services/firebase-admin.js';
import {
  buildEmailJobId,
  createBackgroundWorker,
  processBackgroundJob,
} from './worker.js';

class InMemoryFirestore {
  public readonly docs = new Map<string, Record<string, unknown>>();
  public readonly writesByPath: string[] = [];
  private txQueue: Promise<void> = Promise.resolve();

  seed(path: string, data: Record<string, unknown>): void {
    this.docs.set(path, { ...data });
  }

  asFirestore(): admin.firestore.Firestore {
    const makeDocRef = (fullPath: string) => ({
      id: fullPath.split('/').at(-1) ?? '',
      path: fullPath,
      get: () =>
        Promise.resolve({
          exists: this.docs.has(fullPath),
          id: fullPath.split('/').at(-1) ?? '',
          data: () => this.docs.get(fullPath),
        }),
      set: (payload: Record<string, unknown>, opts?: { merge?: boolean }) => {
        this.writesByPath.push(fullPath);
        const existing = opts?.merge ? (this.docs.get(fullPath) ?? {}) : {};
        this.docs.set(fullPath, { ...existing, ...payload });
        return Promise.resolve();
      },
      collection: (subCol: string) => makeCollection(`${fullPath}/${subCol}`),
    });

    const makeQuery = (
      colPath: string,
      filters: Array<{ field: string; value: unknown }>,
      options: {
        sortById?: boolean;
        afterId?: string;
        limitCount?: number;
      } = {},
    ) => {
      const api = {
        where: (field: string, _op: string, value: unknown) =>
          makeQuery(colPath, [...filters, { field, value }], options),
        orderBy: () => makeQuery(colPath, filters, { ...options, sortById: true }),
        startAfter: (cursorDoc: { id: string }) =>
          makeQuery(colPath, filters, { ...options, afterId: cursorDoc.id }),
        limit: (n: number) =>
          makeQuery(colPath, filters, { ...options, limitCount: n }),
        get: () => {
          const prefix = `${colPath}/`;
          let matched = Array.from(this.docs.entries())
            .filter(([key]) => {
              if (!key.startsWith(prefix)) {
                return false;
              }
              const rest = key.slice(prefix.length);
              return !rest.includes('/');
            })
            .filter(([, data]) =>
              filters.every((f) => data[f.field] === f.value),
            )
            .map(([key, data]) => ({
              id: key.slice(prefix.length),
              data: () => data,
            }));

          if (options.sortById) {
            matched.sort((a, b) => a.id.localeCompare(b.id));
          }
          if (options.afterId !== undefined) {
            const afterId = options.afterId;
            const idx = matched.findIndex((d) => d.id === afterId);
            matched = idx >= 0 ? matched.slice(idx + 1) : [];
          }
          if (options.limitCount !== undefined) {
            matched = matched.slice(0, options.limitCount);
          }

          return Promise.resolve({ docs: matched });
        },
      };
      return api;
    };

    const makeCollection = (colPath: string) => ({
      doc: (id: string) => makeDocRef(`${colPath}/${id}`),
      where: (field: string, _op: string, value: unknown) =>
        makeQuery(colPath, [{ field, value }]),
      get: () => makeQuery(colPath, []).get(),
    });

    return {
      collection: (name: string) => makeCollection(name),
      runTransaction: async <T>(
        fn: (tx: admin.firestore.Transaction) => Promise<T>,
      ): Promise<T> => {
        const prev = this.txQueue;
        let release!: () => void;
        this.txQueue = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        try {
          const tx = {
            get: (ref: { path: string }) =>
              Promise.resolve({
                exists: this.docs.has(ref.path),
                data: () => this.docs.get(ref.path),
              }),
            set: (
              ref: { path: string },
              data: Record<string, unknown>,
              opts?: { merge?: boolean },
            ) => {
              this.writesByPath.push(ref.path);
              const existing = opts?.merge
                ? (this.docs.get(ref.path) ?? {})
                : {};
              this.docs.set(ref.path, { ...existing, ...data });
              return tx;
            },
          } as unknown as admin.firestore.Transaction;
          return await fn(tx);
        } finally {
          release();
        }
      },
    } as unknown as admin.firestore.Firestore;
  }
}

describe('background-worker Stage 2 queues, processors, idempotency & shutdown', () => {
  beforeEach(() => {
    queueCloseMock.mockResolvedValue(undefined);
    queueAddMock.mockResolvedValue({ id: 'enqueued-1' });
    sendMailMock.mockResolvedValue({ messageId: 'smtp-msg-1' });
  });

  afterEach(() => {
    constructedWorkers.length = 0;
    queueCloseMock.mockClear();
    queueAddMock.mockClear();
    sendMailMock.mockClear();
    transportCloseMock.mockClear();
    vi.restoreAllMocks();
  });

  it('registers all five Stage 2 workers plus legacy BACKGROUND_JOBS, enforces mapping, and shuts down gracefully', async () => {
    const store = new InMemoryFirestore();
    const quitMock = vi.fn().mockResolvedValue('OK');
    const disconnectMock = vi.fn();
    const mockRedis = {
      status: 'ready',
      quit: quitMock,
      disconnect: disconnectMock,
    } as unknown as Redis;

    const storagePutMock = vi
      .fn<BackgroundStorageAdapter['putObject']>()
      .mockResolvedValue({
        key: 'certificates/t1/cert-1.pdf',
        sizeBytes: 512,
        contentType: 'application/pdf',
      });
    const emailSendMock = vi
      .fn<BackgroundEmailAdapter['sendEmail']>()
      .mockResolvedValue({
        messageId: 'msg-1',
        accepted: ['a@b.edu'],
        deliveredAt: '2026-12-18T00:00:00.000Z',
      });
    const emailCloseMock = vi.fn().mockResolvedValue(undefined);

    const bundle = createBackgroundWorker({
      config: {
        ...getBackgroundWorkerConfig(),
        concurrency: 6,
        recoveryIntervalMs: 0,
      },
      connection: mockRedis,
      getDb: () => store.asFirestore(),
      storage: { putObject: storagePutMock },
      email: { sendEmail: emailSendMock, close: emailCloseMock },
    });

    expect(constructedWorkers.map((w) => w.queueName)).toEqual([
      QueueName.CERTIFICATES_PDF,
      QueueName.ROSTER_IMPORTS,
      QueueName.ANALYTICS_AGGREGATES,
      QueueName.USAGE_METERING,
      QueueName.EMAIL_NOTIFICATIONS,
      QueueName.GROWTH_EVENTS,
      QueueName.BACKGROUND_JOBS,
    ]);
    for (const w of constructedWorkers) {
      expect(w.opts.concurrency).toBe(6);
    }

    // Verify queue-to-processor mapping & backward-compatible BACKGROUND_JOBS processor
    const legacyEntry = constructedWorkers.find(
      (w) => w.queueName === (QueueName.BACKGROUND_JOBS as string),
    );
    const legacyRes = await legacyEntry?.processor({
      data: {
        type: BackgroundJobType.SEND_EMAIL,
        correlationId: 'corr-legacy',
        data: {},
      },
    } as unknown as Job<unknown>);
    expect(legacyRes).toEqual({
      type: BackgroundJobType.SEND_EMAIL,
      correlationId: 'corr-legacy',
      handled: true,
    });

    const certEntry = constructedWorkers.find(
      (w) => w.queueName === (QueueName.CERTIFICATES_PDF as string),
    );
    await expect(
      certEntry?.processor({
        data: { certificateId: 'cert-1' }, // invalid missing required fields
      } as unknown as Job<unknown>),
    ).rejects.toThrow();

    await certEntry?.processor({
      data: {
        certificateId: 'cert-1',
        tenantId: 't1',
        userId: 'u1',
        recipientName: 'Aarav',
        title: 'DSA',
        verificationCode: 'FC-2026-101',
        issuedAt: '2026-12-18T00:00:00.000Z',
        correlationId: 'corr-1',
        idempotencyKey: 'idem-1',
      },
    } as unknown as Job<unknown>);
    expect(storagePutMock).toHaveBeenCalledTimes(1);

    const emailEntry = constructedWorkers.find(
      (w) => w.queueName === (QueueName.EMAIL_NOTIFICATIONS as string),
    );
    await emailEntry?.processor({
      data: {
        tenantId: 't1',
        to: ['student@college.edu'],
        subject: 'Welcome',
        text: 'Hello',
        correlationId: 'corr-email',
        idempotencyKey: 'idem-email-w',
      },
    } as unknown as Job<unknown>);
    expect(emailSendMock).toHaveBeenCalledTimes(1);

    await bundle.close();
    for (const w of constructedWorkers) {
      expect(w.close).toHaveBeenCalledTimes(1);
    }
    expect(queueCloseMock).toHaveBeenCalledTimes(2);
    expect(emailCloseMock).toHaveBeenCalledTimes(1);
    expect(quitMock).toHaveBeenCalledTimes(1);

    const standaloneLegacy = await processBackgroundJob({
      data: {
        type: BackgroundJobType.GENERATE_CERTIFICATE,
        correlationId: 'c-1',
        data: {},
      },
    } as unknown as Job<{
      type: BackgroundJobType;
      correlationId: string;
      data: Record<string, unknown>;
    }>);
    expect(standaloneLegacy.handled).toBe(true);
  });

  it('records dead-letter logs and immutable Firestore record only on final retry exhaustion', async () => {
    const store = new InMemoryFirestore();
    const errorLogMock = vi.fn();
    const dlq = new DeadLetterService(() => store.asFirestore(), {
      error: errorLogMock,
    });

    // Non-final failure (attempt 1 of 3) must NOT dead-letter
    const nonFinal = await dlq.recordIfFinalFailure(
      QueueName.CERTIFICATES_PDF,
      {
        id: 'job-1',
        name: 'render-cert',
        attemptsMade: 1,
        opts: { attempts: 3 },
        data: { tenantId: 't1', correlationId: 'corr-1' },
      } as unknown as Job<unknown>,
      new Error('transient storage timeout'),
    );
    expect(nonFinal).toBeNull();
    expect(errorLogMock).not.toHaveBeenCalled();

    // Final failure (attempt 3 of 3) dead-letters cleanly and redacts secrets
    const finalEntry = await dlq.recordIfFinalFailure(
      QueueName.EMAIL_NOTIFICATIONS,
      {
        id: 'job-2',
        name: 'send-email',
        attemptsMade: 3,
        opts: { attempts: 3 },
        data: { tenantId: 't1', correlationId: 'corr-2' },
      } as unknown as Job<unknown>,
      new Error('SMTP auth failed token=super-secret-value'),
    );

    expect(finalEntry).not.toBeNull();
    expect(finalEntry?.immutable).toBe(true);
    expect(finalEntry?.errorMessage).toContain('token=[REDACTED]');
    expect(finalEntry?.errorMessage).not.toContain('super-secret-value');
    expect(errorLogMock).toHaveBeenCalledTimes(1);
    expect(store.docs.has(`deadLetterJobs/${finalEntry?.id}`)).toBe(true);
  });

  it('initializes Firebase Admin using mocked ADC, cert, or throws when unconfigured', () => {
    const prevCreds = process.env['GOOGLE_APPLICATION_CREDENTIALS'];
    const prevProject = process.env['FIREBASE_PROJECT_ID'];
    const prevEmulator = process.env['FIRESTORE_EMULATOR_HOST'];
    const prevEmail = process.env['FIREBASE_CLIENT_EMAIL'];
    const prevKey = process.env['FIREBASE_PRIVATE_KEY'];

    try {
      delete process.env['GOOGLE_APPLICATION_CREDENTIALS'];
      delete process.env['FIREBASE_PROJECT_ID'];
      delete process.env['FIRESTORE_EMULATOR_HOST'];
      delete process.env['FIREBASE_CLIENT_EMAIL'];
      delete process.env['FIREBASE_PRIVATE_KEY'];

      vi.spyOn(admin, 'apps', 'get').mockReturnValue([]);
      expect(() =>
        initializeBackgroundFirebaseApp({
          firebaseProjectId: '',
          firebaseStorageBucket: '',
        }),
      ).toThrow(FirebaseNotConfiguredError);

      process.env['GOOGLE_APPLICATION_CREDENTIALS'] = '/tmp/adc.json';
      const appDefaultSpy = vi
        .spyOn(admin.credential, 'applicationDefault')
        .mockReturnValue({} as admin.credential.Credential);
      const initSpy = vi
        .spyOn(admin, 'initializeApp')
        .mockReturnValue({ name: '[DEFAULT]' } as admin.app.App);

      const app = initializeBackgroundFirebaseApp({
        firebaseProjectId: 'fun-code-prod',
        firebaseStorageBucket: 'fun-code-prod.appspot.com',
      });
      expect(app.name).toBe('[DEFAULT]');
      expect(appDefaultSpy).toHaveBeenCalledTimes(1);
      expect(initSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'fun-code-prod',
          storageBucket: 'fun-code-prod.appspot.com',
        }),
      );
    } finally {
      process.env['GOOGLE_APPLICATION_CREDENTIALS'] = prevCreds;
      process.env['FIREBASE_PROJECT_ID'] = prevProject;
      process.env['FIRESTORE_EMULATOR_HOST'] = prevEmulator;
      process.env['FIREBASE_CLIENT_EMAIL'] = prevEmail;
      process.env['FIREBASE_PRIVATE_KEY'] = prevKey;
    }
  });

  it('generates PDF certificates once and deduplicates repeat jobs idempotently', async () => {
    const store = new InMemoryFirestore();
    const putObjectMock = vi
      .fn<(input: PutStorageObjectInput) => ReturnType<BackgroundStorageAdapter['putObject']>>()
      .mockResolvedValue({
        key: 'certificates/t1/cert-101.pdf',
        sizeBytes: 1200,
        contentType: 'application/pdf',
      });

    const payload = {
      certificateId: 'cert-101',
      tenantId: 't1',
      userId: 'u1',
      recipientName: 'Diya Patel',
      title: 'Algorithms Mastery',
      verificationCode: 'FC-2026-ALG01',
      issuedAt: '2026-12-18T00:00:00.000Z',
      correlationId: 'corr-cert',
      idempotencyKey: 'idem-cert-101',
    };

    const first = await processCertificatePdfJob(payload, {
      db: store.asFirestore(),
      storage: { putObject: putObjectMock },
    });
    expect(first.deduplicated).toBe(false);
    expect(first.storageKey).toBe('certificates/t1/cert-101.pdf');
    expect(putObjectMock).toHaveBeenCalledTimes(1);
    const uploadedInput = putObjectMock.mock.calls[0]?.[0];
    expect(uploadedInput?.body.subarray(0, 4).toString('utf8')).toBe('%PDF');

    const second = await processCertificatePdfJob(payload, {
      db: store.asFirestore(),
      storage: { putObject: putObjectMock },
    });
    expect(second.deduplicated).toBe(true);
    expect(putObjectMock).toHaveBeenCalledTimes(1);
  });

  it('enforces certificate render-lock ownership across concurrent forceRegenerate, expiry takeover, stale commit, and orphan cleanup', async () => {
    const baseCertPayload = {
      certificateId: 'cert-regen-1',
      tenantId: 't1',
      userId: 'u1',
      recipientName: 'Ada Lovelace',
      title: 'Distributed Systems',
      verificationCode: 'FC-2026-DS01',
      issuedAt: '2026-12-18T00:00:00.000Z',
      forceRegenerate: true,
      correlationId: 'corr-regen',
    };

    // 1. Concurrent forceRegenerate attempts -> only 1 acquires lock & uploads, second gets CertificateRenderInFlightError
    const concurrentStore = new InMemoryFirestore();
    concurrentStore.seed('certificates/cert-regen-1', {
      id: 'cert-regen-1',
      tenantId: 't1',
      storageKey: 'certificates/t1/cert-regen-1.pdf',
      pdfSizeBytes: 500,
      lastRenderRequestKey: 'old-key',
    });

    let releaseUpload!: () => void;
    const uploadGate = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    const concurrentPut = vi.fn(async (input: PutStorageObjectInput) => {
      await uploadGate;
      return {
        key: input.key,
        sizeBytes: input.body.byteLength,
        contentType: input.contentType,
      };
    });

    const p1 = processCertificatePdfJob(
      { ...baseCertPayload, idempotencyKey: 'regen-1' },
      {
        db: concurrentStore.asFirestore(),
        storage: { putObject: concurrentPut },
        renderPdf: () => Promise.resolve(Buffer.from('%PDF-1')),
        nowMs: () => 10_000,
      },
    );
    const p2 = processCertificatePdfJob(
      { ...baseCertPayload, idempotencyKey: 'regen-2' },
      {
        db: concurrentStore.asFirestore(),
        storage: { putObject: concurrentPut },
        renderPdf: () => Promise.resolve(Buffer.from('%PDF-2')),
        nowMs: () => 10_000,
      },
    );

    releaseUpload();
    const [r1, r2] = await Promise.allSettled([p1, p2]);
    expect(concurrentPut).toHaveBeenCalledTimes(1);
    expect([r1, r2].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      CertificateRenderInFlightError,
    );

    // 2. Expired PROCESSING lock takeover & current-owner commit
    const expiryStore = new InMemoryFirestore();
    expiryStore.seed('certificates/cert-regen-1', {
      id: 'cert-regen-1',
      tenantId: 't1',
      renderStatus: 'PROCESSING',
      renderLockOwner: 'crashed-owner',
      renderLockExpiresAtMs: 5_000,
    });
    const expiryPut = vi.fn((input: PutStorageObjectInput) =>
      Promise.resolve({
        key: input.key,
        sizeBytes: input.body.byteLength,
        contentType: input.contentType,
      }),
    );

    const tookOver = await processCertificatePdfJob(
      { ...baseCertPayload, idempotencyKey: 'regen-takeover' },
      {
        db: expiryStore.asFirestore(),
        storage: { putObject: expiryPut },
        renderPdf: () => Promise.resolve(Buffer.from('%PDF-takeover')),
        nowMs: () => 6_000,
      },
    );
    expect(tookOver.deduplicated).toBe(false);
    expect(expiryStore.docs.get('certificates/cert-regen-1')).toMatchObject({
      renderStatus: 'COMPLETED',
      storageKey: 'certificates/t1/cert-regen-1.pdf',
    });

    // 3. Stale worker loses lock while uploading; newer owner already committed -> must NOT overwrite or delete committed file
    const staleCommittedStore = new InMemoryFirestore();
    const deleteMock1 = vi.fn(() => Promise.resolve(undefined));
    const staleCommittedPut = vi.fn((input: PutStorageObjectInput) => {
      staleCommittedStore.seed('certificates/cert-regen-1', {
        id: 'cert-regen-1',
        tenantId: 't1',
        renderStatus: 'COMPLETED',
        storageKey: 'certificates/t1/cert-regen-1.pdf',
        pdfSizeBytes: 999,
      });
      return Promise.resolve({
        key: input.key,
        sizeBytes: input.body.byteLength,
        contentType: input.contentType,
      });
    });

    await expect(
      processCertificatePdfJob(
        { ...baseCertPayload, idempotencyKey: 'regen-stale-1' },
        {
          db: staleCommittedStore.asFirestore(),
          storage: { putObject: staleCommittedPut, deleteObject: deleteMock1 },
          renderPdf: () => Promise.resolve(Buffer.from('%PDF-stale')),
        },
      ),
    ).rejects.toBeInstanceOf(CertificateRenderLockLostError);
    expect(deleteMock1).not.toHaveBeenCalled();
    expect(
      staleCommittedStore.docs.get('certificates/cert-regen-1')?.['pdfSizeBytes'],
    ).toBe(999);

    // 4. Stale worker loses lock to an in-progress new owner (no committed storageKey) -> cleans up orphaned upload
    const orphanStore = new InMemoryFirestore();
    const deleteMock2 = vi.fn(() => Promise.resolve(undefined));
    const orphanPut = vi.fn((input: PutStorageObjectInput) => {
      orphanStore.seed('certificates/cert-regen-1', {
        id: 'cert-regen-1',
        tenantId: 't1',
        renderStatus: 'PROCESSING',
        renderLockOwner: 'new-owner-in-progress',
        renderLockExpiresAtMs: 999_999,
      });
      return Promise.resolve({
        key: input.key,
        sizeBytes: input.body.byteLength,
        contentType: input.contentType,
      });
    });

    await expect(
      processCertificatePdfJob(
        { ...baseCertPayload, idempotencyKey: 'regen-orphan' },
        {
          db: orphanStore.asFirestore(),
          storage: { putObject: orphanPut, deleteObject: deleteMock2 },
          renderPdf: () => Promise.resolve(Buffer.from('%PDF-orphan')),
        },
      ),
    ).rejects.toBeInstanceOf(CertificateRenderLockLostError);
    expect(deleteMock2).toHaveBeenCalledWith(
      'certificates/t1/cert-regen-1.pdf',
    );
  });

  it('validates CSV roster rows, blocks privileged role elevation, enforces limits, and deduplicates repeat imports', async () => {
    const store = new InMemoryFirestore();
    store.seed('tenants/t1', { name: 'NIT Test', plan: 'college-pro' });
    const enqueueEmail = vi.fn().mockResolvedValue(undefined);

    const csv = [
      'email,displayName,role,batch',
      'student1@college.edu,Student One,STUDENT,2026-A',
      'mentor1@college.edu,Mentor One,MENTOR,',
      'attacker1@college.edu,Evil Super,SUPER_ADMIN,',
      'attacker2@college.edu,Evil Platform,PLATFORM_ADMIN,',
      'attacker3@college.edu,Evil College,COLLEGE_ADMIN,',
      'not-an-email,Bad Email,STUDENT,',
    ].join('\n');

    const payload = {
      importId: 'imp-1',
      tenantId: 't1',
      actorId: 'admin-1',
      csvContent: csv,
      sendInvitationEmails: true,
      correlationId: 'corr-roster',
      idempotencyKey: 'idem-roster-1',
    };

    const res = await processRosterImportJob(payload, {
      db: store.asFirestore(),
      config: { rosterMaxBytes: 1024 * 1024, rosterMaxRows: 100 },
      enqueueEmail,
    });

    expect(res.totalRows).toBe(6);
    expect(res.importedCount).toBe(2);
    expect(res.rejectedCount).toBe(4);
    expect(res.emailsEnqueued).toBe(2);
    expect(enqueueEmail).toHaveBeenCalledTimes(2);

    // Ensure no SUPER_ADMIN / PLATFORM_ADMIN / COLLEGE_ADMIN membership was created
    const writtenMemberships = Array.from(store.docs.entries()).filter(
      ([k]) => k.startsWith('tenants/t1/memberships/'),
    );
    expect(writtenMemberships).toHaveLength(2);
    for (const [, mData] of writtenMemberships) {
      expect([Role.STUDENT, Role.MENTOR]).toContain(mData['role']);
      expect(mData['tenantId']).toBe('t1');
      expect(mData['status']).toBe(AccountStatus.INVITED);
    }

    // Replaying same importId + idempotencyKey deduplicates without duplicating emails
    const replay = await processRosterImportJob(payload, {
      db: store.asFirestore(),
      config: { rosterMaxBytes: 1024 * 1024, rosterMaxRows: 100 },
      enqueueEmail,
    });
    expect(replay.deduplicated).toBe(true);
    expect(enqueueEmail).toHaveBeenCalledTimes(2);

    // Enforces row limit
    await expect(
      processRosterImportJob(
        { ...payload, importId: 'imp-over', idempotencyKey: 'idem-over' },
        {
          db: store.asFirestore(),
          config: { rosterMaxBytes: 1024 * 1024, rosterMaxRows: 2 },
        },
      ),
    ).rejects.toThrow(/exceeds limit/);
  });

  it('never reactivates or modifies SUSPENDED, LOCKED, or DELETED memberships during roster import', async () => {
    const store = new InMemoryFirestore();
    store.seed('tenants/t1', { name: 'NIT Test', plan: 'college-pro' });

    const seedExistingMember = (
      uid: string,
      email: string,
      role: Role,
      status: AccountStatus,
    ): void => {
      store.seed(`users/${uid}`, {
        id: uid,
        email,
        displayName: uid,
        status: AccountStatus.ACTIVE,
      });
      store.seed(`tenants/t1/memberships/${uid}`, {
        id: uid,
        tenantId: 't1',
        userId: uid,
        role,
        status,
      });
    };

    seedExistingMember('u-susp', 'suspended@college.edu', Role.MENTOR, AccountStatus.SUSPENDED);
    seedExistingMember('u-lock', 'locked@college.edu', Role.CONTEST_MANAGER, AccountStatus.LOCKED);
    seedExistingMember('u-del', 'deleted@college.edu', Role.CONTENT_REVIEWER, AccountStatus.DELETED);
    seedExistingMember('u-act', 'active@college.edu', Role.MENTOR, AccountStatus.ACTIVE);

    const enqueueEmail = vi.fn().mockResolvedValue(undefined);
    const csv = [
      'email,displayName,role',
      'suspended@college.edu,Suspended User,STUDENT',
      'locked@college.edu,Locked User,STUDENT',
      'deleted@college.edu,Deleted User,STUDENT',
      'active@college.edu,Active User,STUDENT',
      'newstudent@college.edu,New Student,STUDENT',
    ].join('\n');

    const res = await processRosterImportJob(
      {
        importId: 'imp-disabled-guard',
        tenantId: 't1',
        actorId: 'admin-1',
        csvContent: csv,
        sendInvitationEmails: true,
        correlationId: 'corr-disabled-guard',
        idempotencyKey: 'idem-disabled-guard',
      },
      {
        db: store.asFirestore(),
        config: { rosterMaxBytes: 1024 * 1024, rosterMaxRows: 100 },
        enqueueEmail,
      },
    );

    expect(res.totalRows).toBe(5);
    expect(res.importedCount).toBe(1);
    expect(res.skippedCount).toBe(1);
    expect(res.rejectedCount).toBe(3);
    expect(res.emailsEnqueued).toBe(1);
    expect(enqueueEmail).toHaveBeenCalledTimes(1);

    // Disabled memberships must keep their exact original status and role
    expect(store.docs.get('tenants/t1/memberships/u-susp')).toMatchObject({
      status: AccountStatus.SUSPENDED,
      role: Role.MENTOR,
    });
    expect(store.docs.get('tenants/t1/memberships/u-lock')).toMatchObject({
      status: AccountStatus.LOCKED,
      role: Role.CONTEST_MANAGER,
    });
    expect(store.docs.get('tenants/t1/memberships/u-del')).toMatchObject({
      status: AccountStatus.DELETED,
      role: Role.CONTENT_REVIEWER,
    });
    // Active membership remains ACTIVE / MENTOR
    expect(store.docs.get('tenants/t1/memberships/u-act')).toMatchObject({
      status: AccountStatus.ACTIVE,
      role: Role.MENTOR,
    });
  });

  it('aggregates tenant analytics snapshots idempotently', async () => {
    const store = new InMemoryFirestore();
    store.seed('submissions/s1', {
      tenantId: 't1',
      userId: 'u1',
      verdict: Verdict.ACCEPTED,
      queuedAt: '2026-12-18T10:00:00.000Z',
    });
    store.seed('submissions/s2', {
      tenantId: 't1',
      userId: 'u2',
      verdict: Verdict.WRONG_ANSWER,
      queuedAt: '2026-12-18T11:00:00.000Z',
    });
    store.seed('submissions/s3', {
      tenantId: 't1',
      userId: 'u1',
      verdict: Verdict.ACCEPTED,
      queuedAt: '2026-12-18T12:00:00.000Z',
    });
    // Different tenant must be excluded
    store.seed('submissions/s-other', {
      tenantId: 't2',
      userId: 'u9',
      verdict: Verdict.ACCEPTED,
      queuedAt: '2026-12-18T12:00:00.000Z',
    });

    const payload = {
      tenantId: 't1',
      periodKey: '2026-12',
      granularity: 'monthly' as const,
      correlationId: 'corr-analytics',
      idempotencyKey: 'idem-analytics-1',
    };

    const first = await processAnalyticsAggregateJob(payload, {
      db: store.asFirestore(),
    });
    expect(first.deduplicated).toBe(false);
    expect(first.totalSubmissions).toBe(3);
    expect(first.acceptedCount).toBe(2);
    expect(first.passRate).toBe(66.67);
    expect(first.activeLearnerCount).toBe(2);

    const replay = await processAnalyticsAggregateJob(payload, {
      db: store.asFirestore(),
    });
    expect(replay.deduplicated).toBe(true);
    expect(replay.totalSubmissions).toBe(3);
  });

  it('filters analytics submissions strictly across Timestamp, Date, ISO string, missing, invalid, and daily/monthly periods', async () => {
    const store = new InMemoryFirestore();

    // 1. Firestore Timestamp-like object inside 2026-12-18
    store.seed('submissions/s-ts-in', {
      tenantId: 't1',
      userId: 'u1',
      verdict: Verdict.ACCEPTED,
      queuedAt: { toDate: () => new Date('2026-12-18T08:30:00.000Z') },
    });
    // 2. JavaScript Date object inside 2026-12-18
    store.seed('submissions/s-date-in', {
      tenantId: 't1',
      userId: 'u2',
      verdict: Verdict.WRONG_ANSWER,
      queuedAt: new Date('2026-12-18T14:00:00.000Z'),
    });
    // 3. Valid ISO string via createdAt fallback inside 2026-12-18
    store.seed('submissions/s-iso-in', {
      tenantId: 't1',
      userId: 'u3',
      verdict: Verdict.ACCEPTED,
      createdAt: '2026-12-18T22:15:00.000Z',
    });
    // 4. Same month (2026-12) but different day (2026-12-19) -> included in monthly, excluded in daily
    store.seed('submissions/s-other-day', {
      tenantId: 't1',
      userId: 'u4',
      verdict: Verdict.ACCEPTED,
      queuedAt: { toDate: () => new Date('2026-12-19T09:00:00.000Z') },
    });
    // 5. Prior month Timestamp -> excluded in both daily and monthly
    store.seed('submissions/s-prev-month', {
      tenantId: 't1',
      userId: 'u5',
      verdict: Verdict.ACCEPTED,
      queuedAt: { toDate: () => new Date('2026-11-30T23:59:59.000Z') },
    });
    // 6. Missing date -> excluded
    store.seed('submissions/s-missing-date', {
      tenantId: 't1',
      userId: 'u6',
      verdict: Verdict.ACCEPTED,
    });
    // 7. Invalid date string & invalid Date -> excluded
    store.seed('submissions/s-invalid-str', {
      tenantId: 't1',
      userId: 'u7',
      verdict: Verdict.ACCEPTED,
      queuedAt: 'not-a-real-date',
    });
    store.seed('submissions/s-invalid-date', {
      tenantId: 't1',
      userId: 'u8',
      verdict: Verdict.ACCEPTED,
      queuedAt: new Date('invalid'),
    });

    const daily = await processAnalyticsAggregateJob(
      {
        tenantId: 't1',
        periodKey: '2026-12-18',
        granularity: 'daily',
        correlationId: 'corr-daily',
        idempotencyKey: 'idem-daily-1',
      },
      { db: store.asFirestore() },
    );
    expect(daily.totalSubmissions).toBe(3);
    expect(daily.acceptedCount).toBe(2);
    expect(daily.activeLearnerCount).toBe(3);

    const monthly = await processAnalyticsAggregateJob(
      {
        tenantId: 't1',
        periodKey: '2026-12',
        granularity: 'monthly',
        correlationId: 'corr-monthly',
        idempotencyKey: 'idem-monthly-1',
      },
      { db: store.asFirestore() },
    );
    expect(monthly.totalSubmissions).toBe(4);
    expect(monthly.acceptedCount).toBe(3);
    expect(monthly.activeLearnerCount).toBe(4);
  });

  it('filters usage rollup events strictly for Timestamp, Date, missing, invalid, and out-of-period dates', async () => {
    const store = new InMemoryFirestore();
    store.seed('tenantUsage/t1_2026-12', {
      id: 't1_2026-12',
      tenantId: 't1',
      periodKey: '2026-12',
      submissionsCount: 10,
    });
    store.seed('usageEvents/e-ts-in', {
      tenantId: 't1',
      usageType: 'submissions',
      quantity: 2,
      occurredAt: { toDate: () => new Date('2026-12-05T10:00:00.000Z') },
    });
    store.seed('usageEvents/e-date-in', {
      tenantId: 't1',
      usageType: 'aiRequests',
      quantity: 3,
      occurredAt: new Date('2026-12-10T10:00:00.000Z'),
    });
    store.seed('usageEvents/e-prev-month', {
      tenantId: 't1',
      usageType: 'submissions',
      quantity: 99,
      occurredAt: { toDate: () => new Date('2026-11-20T10:00:00.000Z') },
    });
    store.seed('usageEvents/e-missing', {
      tenantId: 't1',
      usageType: 'submissions',
      quantity: 50,
    });
    store.seed('usageEvents/e-invalid', {
      tenantId: 't1',
      usageType: 'submissions',
      quantity: 75,
      occurredAt: 'invalid-date',
    });

    await processUsageMeteringJob(
      {
        operation: 'rollup-snapshot',
        tenantId: 't1',
        periodKey: '2026-12',
        correlationId: 'corr-rollup-ts',
        idempotencyKey: 'idem-rollup-ts',
      },
      { db: store.asFirestore(), enqueueEmail: () => Promise.resolve(undefined) },
    );

    const rollup = store.docs.get('usageRollups/t1_2026-12') as {
      eventCount: number;
      totalsByResource: Record<string, number>;
    };
    expect(rollup.eventCount).toBe(2);
    expect(rollup.totalsByResource).toEqual({
      submissions: 2,
      aiRequests: 3,
    });
  });

  it('deduplicates usage threshold alerts, relays pending outbox, and NEVER increments tenantUsage counters', async () => {
    const store = new InMemoryFirestore();
    const initialUsage = {
      id: 't1_2026-12',
      tenantId: 't1',
      periodKey: '2026-12',
      submissionsCount: 4250,
      aiRequestsCount: 700,
      storageBytesUsed: 1024,
      activeUsersCount: 50,
      computeSecondsUsed: 300,
    };
    store.seed('tenants/t1', { name: 'Demo College', plan: 'spark-free' });
    store.seed('tenantUsage/t1_2026-12', initialUsage);
    store.seed('tenants/t1/memberships/admin-u1', {
      userId: 'admin-u1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seed('users/admin-u1', {
      email: 'college-admin@demo.edu',
      status: AccountStatus.ACTIVE,
    });
    store.seed('usageEvents/evt-1', {
      tenantId: 't1',
      usageType: 'submissions',
      quantity: 4250,
      occurredAt: '2026-12-18T00:00:00.000Z',
    });

    const enqueueEmail = vi.fn().mockResolvedValue(undefined);
    const alertPayload = {
      operation: 'threshold-alert' as const,
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions' as const,
      thresholdPercent: 85 as const,
      currentValue: 4250,
      limitValue: 5000,
      correlationId: 'corr-u1',
      idempotencyKey: 'idem-u1',
    };

    const firstAlert = await processUsageMeteringJob(alertPayload, {
      db: store.asFirestore(),
      enqueueEmail,
    });
    expect(firstAlert.deduplicated).toBe(false);
    expect(firstAlert.notificationsCreated).toBe(1);
    expect(firstAlert.emailQueued).toBe(true);
    expect(enqueueEmail).toHaveBeenCalledTimes(1);

    // Retry / duplicate threshold-alert must be deduplicated cleanly
    const duplicateAlert = await processUsageMeteringJob(alertPayload, {
      db: store.asFirestore(),
      enqueueEmail,
    });
    expect(duplicateAlert.deduplicated).toBe(true);
    expect(duplicateAlert.notificationsCreated).toBe(0);
    expect(enqueueEmail).toHaveBeenCalledTimes(1);

    // Seed an orphaned PENDING outbox alert (simulating Redis drop after API tx commit) and run rollup-snapshot
    store.seed('usageThresholdOutbox/orphan-70', {
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'aiRequests',
      thresholdPercent: 70,
      currentValue: 700,
      limitValue: 1000,
      status: 'PENDING',
      correlationId: 'corr-orphan',
      idempotencyKey: 'usage-threshold:orphan-70',
    });

    const rollup = await processUsageMeteringJob(
      {
        operation: 'rollup-snapshot',
        tenantId: 't1',
        periodKey: '2026-12',
        correlationId: 'corr-rollup',
        idempotencyKey: 'idem-rollup',
      },
      { db: store.asFirestore(), enqueueEmail },
    );

    expect(rollup.operation).toBe('rollup-snapshot');
    expect(rollup.outboxRelayedCount).toBe(1);
    expect(store.docs.has('usageRollups/t1_2026-12')).toBe(true);

    // PROOF: tenantUsage counters were NEVER written or incremented by the background worker
    const tenantUsageWrites = store.writesByPath.filter((p) =>
      p.startsWith('tenantUsage/'),
    );
    expect(tenantUsageWrites).toHaveLength(0);
    expect(store.docs.get('tenantUsage/t1_2026-12')).toEqual(initialUsage);
  });

  it('deduplicates email deliveries and keeps credentials/content out of console logs', async () => {
    const store = new InMemoryFirestore();
    const consoleSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    const consoleAdapter = new ConsoleBackgroundEmailAdapter();
    const emailPayload = {
      tenantId: 't1',
      to: ['student@college.edu'],
      subject: 'Your Certificate',
      text: 'Secret OTP body should not be logged',
      templateKey: 'certificate-issued',
      correlationId: 'corr-mail',
      idempotencyKey: 'idem-mail-1',
    };

    const first = await processEmailNotificationJob(emailPayload, {
      db: store.asFirestore(),
      email: consoleAdapter,
    });
    expect(first.deduplicated).toBe(false);
    expect(consoleSpy).toHaveBeenCalledTimes(1);
    expect(consoleSpy.mock.calls[0]?.[0]).not.toContain(
      'Secret OTP body should not be logged',
    );

    // Replay with same idempotencyKey deduplicates without resending
    const replay = await processEmailNotificationJob(emailPayload, {
      db: store.asFirestore(),
      email: consoleAdapter,
    });
    expect(replay.deduplicated).toBe(true);
    expect(consoleSpy).toHaveBeenCalledTimes(1);

    // Verify SMTP adapter uses mocked nodemailer without exposing credentials
    const smtpAdapter = new SmtpBackgroundEmailAdapter(
      'noreply@funcode.local',
      'smtp.example.com',
      587,
      false,
      'smtp-user',
      'smtp-secret-pass',
    );
    const smtpRes = await processEmailNotificationJob(
      { ...emailPayload, idempotencyKey: 'idem-mail-smtp' },
      { db: store.asFirestore(), email: smtpAdapter },
    );
    expect(smtpRes.deduplicated).toBe(false);
    expect(smtpRes.messageId).toBe('smtp-msg-1');
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    await smtpAdapter.close();
    expect(transportCloseMock).toHaveBeenCalledTimes(1);
  });

  it('enforces PROCESSING lease ownership for concurrent, active, expired, failed/retried, and stale email deliveries', async () => {
    const basePayload = {
      tenantId: 't1',
      to: ['student@college.edu'],
      subject: 'Contest Reminder',
      text: 'Starts in 1 hour',
      templateKey: 'contest-reminder',
      correlationId: 'corr-lease',
      idempotencyKey: 'idem-lease-1',
    };

    // 1. Concurrent duplicate jobs -> only 1 sends, second fails with EmailDeliveryInFlightError
    const concurrentStore = new InMemoryFirestore();
    let releaseSend!: () => void;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    const concurrentSend = vi.fn(async () => {
      await sendGate;
      return {
        messageId: 'msg-concurrent',
        accepted: ['student@college.edu'],
        deliveredAt: '2026-12-19T00:00:00.000Z',
      };
    });

    const p1 = processEmailNotificationJob(basePayload, {
      db: concurrentStore.asFirestore(),
      email: { sendEmail: concurrentSend },
      nowMs: () => 1_000_000,
    });
    const p2 = processEmailNotificationJob(basePayload, {
      db: concurrentStore.asFirestore(),
      email: { sendEmail: concurrentSend },
      nowMs: () => 1_000_000,
    });
    releaseSend();
    const [r1, r2] = await Promise.allSettled([p1, p2]);
    expect(concurrentSend).toHaveBeenCalledTimes(1);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      EmailDeliveryInFlightError,
    );

    // 2. Active PROCESSING lease rejects without sending; expired PROCESSING lease recovers and sends
    const leaseStore = new InMemoryFirestore();
    const expiredStoreSend = vi.fn(() =>
      Promise.resolve({
        messageId: 'msg-recovered',
        accepted: ['student@college.edu'],
        deliveredAt: '2026-12-19T00:01:00.000Z',
      }),
    );
    const deliveryId = createHash('sha256')
      .update('t1:idem-lease-1')
      .digest('hex');
    leaseStore.seed(`emailDeliveries/${deliveryId}`, {
      id: deliveryId,
      tenantId: 't1',
      status: 'PROCESSING',
      leaseOwner: 'crashed-worker',
      leaseExpiresAtMs: 5000,
    });

    await expect(
      processEmailNotificationJob(basePayload, {
        db: leaseStore.asFirestore(),
        email: { sendEmail: expiredStoreSend },
        nowMs: () => 4000,
      }),
    ).rejects.toBeInstanceOf(EmailDeliveryInFlightError);
    expect(expiredStoreSend).not.toHaveBeenCalled();

    const recovered = await processEmailNotificationJob(basePayload, {
      db: leaseStore.asFirestore(),
      email: { sendEmail: expiredStoreSend },
      nowMs: () => 6000,
    });
    expect(recovered.deduplicated).toBe(false);
    expect(recovered.messageId).toBe('msg-recovered');
    expect(expiredStoreSend).toHaveBeenCalledTimes(1);

    // 3. Failed email delivery marks FAILED (never SENT), and retry succeeds
    const retryStore = new InMemoryFirestore();
    const flakySend = vi
      .fn()
      .mockRejectedValueOnce(new Error('SMTP timeout'))
      .mockResolvedValueOnce({
        messageId: 'msg-retried',
        accepted: ['student@college.edu'],
        deliveredAt: '2026-12-19T00:02:00.000Z',
      });

    await expect(
      processEmailNotificationJob(basePayload, {
        db: retryStore.asFirestore(),
        email: { sendEmail: flakySend },
      }),
    ).rejects.toThrow('SMTP timeout');
    expect(retryStore.docs.get(`emailDeliveries/${deliveryId}`)).toMatchObject({
      status: 'FAILED',
    });

    const retried = await processEmailNotificationJob(basePayload, {
      db: retryStore.asFirestore(),
      email: { sendEmail: flakySend },
    });
    expect(retried.deduplicated).toBe(false);
    expect(retried.messageId).toBe('msg-retried');
    expect(retryStore.docs.get(`emailDeliveries/${deliveryId}`)).toMatchObject({
      status: 'SENT',
      messageId: 'msg-retried',
    });

    // 4. Stale worker cannot overwrite newer owner's SENT state after lease takeover
    const staleStore = new InMemoryFirestore();
    const staleSend = vi.fn(() => {
      // Simulate another worker taking over and completing while stale worker was sending
      staleStore.seed(`emailDeliveries/${deliveryId}`, {
        id: deliveryId,
        tenantId: 't1',
        status: 'SENT',
        messageId: 'msg-newer-owner',
      });
      return Promise.resolve({
        messageId: 'msg-stale-worker',
        accepted: ['student@college.edu'],
        deliveredAt: '2026-12-19T00:03:00.000Z',
      });
    });

    await expect(
      processEmailNotificationJob(basePayload, {
        db: staleStore.asFirestore(),
        email: { sendEmail: staleSend },
      }),
    ).rejects.toBeInstanceOf(EmailDeliveryLeaseLostError);
    expect(staleStore.docs.get(`emailDeliveries/${deliveryId}`)).toMatchObject({
      status: 'SENT',
      messageId: 'msg-newer-owner',
    });
  });

  it('recovers partial usage threshold notifications on retry without duplicating notifications or completing prematurely', async () => {
    const store = new InMemoryFirestore();
    store.seed('tenants/t1', { name: 'Demo College', plan: 'spark-free' });
    store.seed('tenantUsage/t1_2026-12', {
      id: 't1_2026-12',
      tenantId: 't1',
      periodKey: '2026-12',
      submissionsCount: 4250,
    });
    store.seed('tenants/t1/memberships/admin-u1', {
      userId: 'admin-u1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seed('users/admin-u1', {
      email: 'college-admin@demo.edu',
      status: AccountStatus.ACTIVE,
    });

    const enqueueEmail = vi
      .fn<(email: unknown) => Promise<void>>()
      .mockRejectedValueOnce(new Error('Redis queue temporarily down'))
      .mockResolvedValueOnce(undefined);

    const payload = {
      operation: 'threshold-alert' as const,
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions' as const,
      thresholdPercent: 85 as const,
      currentValue: 4250,
      limitValue: 5000,
      correlationId: 'corr-retry',
      idempotencyKey: 'idem-retry',
    };

    // First attempt fails during email enqueue -> alert must revert to PENDING, NOT COMPLETED
    await expect(
      processUsageMeteringJob(payload, { db: store.asFirestore(), enqueueEmail }),
    ).rejects.toThrow('Redis queue temporarily down');

    const alertEntries = Array.from(store.docs.entries()).filter(([k]) =>
      k.startsWith('usageThresholdAlerts/'),
    );
    expect(alertEntries).toHaveLength(1);
    const alertDocKey = alertEntries[0]?.[0] ?? '';
    expect(alertEntries[0]?.[1]['status']).toBe('PENDING');

    const notifsAfterFail = Array.from(store.docs.entries()).filter(([k]) =>
      k.startsWith('notifications/'),
    );
    expect(notifsAfterFail).toHaveLength(1);

    // Retry succeeds: does NOT create duplicate notification, enqueues email, marks COMPLETED
    const retryRes = await processUsageMeteringJob(payload, {
      db: store.asFirestore(),
      enqueueEmail,
    });
    expect(retryRes.deduplicated).toBe(false);
    expect(retryRes.notificationsCreated).toBe(0);
    expect(retryRes.emailQueued).toBe(true);
    expect(enqueueEmail).toHaveBeenCalledTimes(2);
    expect(store.docs.get(alertDocKey)?.['status']).toBe('COMPLETED');

    // Duplicate delivery after COMPLETED skips cleanly
    const dupRes = await processUsageMeteringJob(payload, {
      db: store.asFirestore(),
      enqueueEmail,
    });
    expect(dupRes.deduplicated).toBe(true);
    expect(enqueueEmail).toHaveBeenCalledTimes(2);

    // Never writes to tenantUsage
    expect(
      store.writesByPath.filter((p) => p.startsWith('tenantUsage/')),
    ).toHaveLength(0);
  });

  it('builds colon-free deterministic SHA-256 BullMQ email job IDs across repeated enqueue requests', async () => {
    const id1 = buildEmailJobId('t1', 'roster-invite:t1:imp-1:a@b.edu');
    const id2 = buildEmailJobId('t1', 'roster-invite:t1:imp-1:a@b.edu');
    const id3 = buildEmailJobId('t2', 'roster-invite:t1:imp-1:a@b.edu');

    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
    expect(id1).toMatch(/^email-[0-9a-f]{64}$/);
    expect(id1).not.toContain(':');
    const store = new InMemoryFirestore();
    store.seed('tenants/t1', {
      id: 't1',
      status: 'ACTIVE',
    });
    const mockRedis = {
      status: 'ready',
      quit: vi.fn().mockResolvedValue('OK'),
      disconnect: vi.fn(),
    } as unknown as Redis;

    const bundle = createBackgroundWorker({
      config: { ...getBackgroundWorkerConfig(), recoveryIntervalMs: 0 },
      connection: mockRedis,
      getDb: () => store.asFirestore(),
      storage: {
        putObject: vi.fn().mockResolvedValue({
          key: 'k',
          sizeBytes: 1,
          contentType: 'application/pdf',
        }),
      },
      email: {
        sendEmail: vi.fn().mockResolvedValue({
          messageId: 'm1',
          accepted: ['a@b.edu'],
          deliveredAt: '2026-12-18T00:00:00.000Z',
        }),
      },
    });

    const rosterEntry = constructedWorkers.find(
      (w) => w.queueName === (QueueName.ROSTER_IMPORTS as string),
    );
    await rosterEntry?.processor({
      data: {
        importId: 'imp-jobid',
        tenantId: 't1',
        actorId: 'admin-1',
        csvContent: 'email,displayName,role\nuser@demo.edu,User,STUDENT',
        sendInvitationEmails: true,
        correlationId: 'corr-j1',
        idempotencyKey: 'idem-j1',
      },
    } as unknown as Job<unknown>);

    expect(queueAddMock).toHaveBeenCalledTimes(1);
    const addCallOpts = queueAddMock.mock.calls[0]?.[2] as { jobId?: string };
    expect(addCallOpts.jobId).toBe(
      buildEmailJobId('t1', 'roster-invite:t1:imp-jobid:user@demo.edu'),
    );
    expect(addCallOpts.jobId).not.toContain(':');
    await bundle.close();
  });

  it('relays PENDING usage outbox records safely with leases and skips active concurrent relays', async () => {
    const store = new InMemoryFirestore();
    store.seed('usageThresholdOutbox/out-pending', {
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'aiRequests',
      thresholdPercent: 70,
      currentValue: 700,
      limitValue: 1000,
      status: 'PENDING',
      correlationId: 'corr-1',
      idempotencyKey: 'usage-threshold:out-pending',
    });
    store.seed('usageThresholdOutbox/out-active-lease', {
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions',
      thresholdPercent: 85,
      currentValue: 4250,
      limitValue: 5000,
      status: 'RELAYING',
      relayLeaseExpiresAtMs: Date.now() + 60_000,
      correlationId: 'corr-2',
      idempotencyKey: 'usage-threshold:out-active-lease',
    });

    const enqueueUsageAlert = vi
      .fn<(...args: unknown[]) => Promise<void>>()
      .mockRejectedValueOnce(new Error('Redis offline'))
      .mockResolvedValueOnce(undefined);

    // First relay fails enqueue -> outbox reverts to PENDING (not stuck in RELAYING)
    const count1 = await relayPendingUsageOutbox({
      db: store.asFirestore(),
      enqueueUsageAlert,
    });
    expect(count1).toBe(0);
    expect(enqueueUsageAlert).toHaveBeenCalledTimes(1);
    expect(
      store.docs.get('usageThresholdOutbox/out-pending')?.['status'],
    ).toBe('PENDING');
    expect(
      store.docs.get('usageThresholdOutbox/out-active-lease')?.['status'],
    ).toBe('RELAYING');

    // Second relay succeeds -> transitions PENDING to DISPATCHED
    const count2 = await relayPendingUsageOutbox({
      db: store.asFirestore(),
      enqueueUsageAlert,
    });
    expect(count2).toBe(1);
    expect(
      store.docs.get('usageThresholdOutbox/out-pending')?.['status'],
    ).toBe('DISPATCHED');
    expect(
      store.writesByPath.filter((p) => p.startsWith('tenantUsage/')),
    ).toHaveLength(0);
  });

  it('spools failed dead-letter writes, recovers them later, preserves create-only docs, and redacts secrets', async () => {
    const store = new InMemoryFirestore();
    const spoolDir = await mkdtemp(path.join(os.tmpdir(), 'funcode-dlq-spool-'));
    let firestoreHealthy = false;
    const errorLogMock = vi.fn();

    const dlq = new DeadLetterService(
      () => {
        if (!firestoreHealthy) {
          throw new Error('Firestore unreachable');
        }
        return store.asFirestore();
      },
      { error: errorLogMock },
      spoolDir,
    );

    try {
      const entry = await dlq.recordIfFinalFailure(
        QueueName.ROSTER_IMPORTS,
        {
          id: 'job-dlq-recover',
          name: 'import-csv',
          attemptsMade: 3,
          opts: { attempts: 3 },
          data: { tenantId: 't1', correlationId: 'corr-dlq' },
        } as unknown as Job<unknown>,
        new Error('Auth rejected secret=top-secret-key-999'),
      );

      expect(entry).not.toBeNull();
      expect(dlq.getPendingCount()).toBe(1);
      expect(store.docs.has(`deadLetterJobs/${entry?.id}`)).toBe(false);

      // Recovery while Firestore is still down keeps record spooled
      const stillDown = await dlq.recoverPendingDeadLetters();
      expect(stillDown).toEqual({ recoveredCount: 0, remainingCount: 1 });

      // Recover via a fresh DeadLetterService instance reading only from disk spool
      firestoreHealthy = true;
      const restartedDlq = new DeadLetterService(
        () => store.asFirestore(),
        { error: errorLogMock },
        spoolDir,
      );
      const recovered = await restartedDlq.recoverPendingDeadLetters();
      expect(recovered).toEqual({ recoveredCount: 1, remainingCount: 0 });

      const persisted = store.docs.get(`deadLetterJobs/${entry?.id}`);
      expect(persisted?.['immutable']).toBe(true);
      expect(persisted?.['errorMessage']).toContain('secret=[REDACTED]');
      expect(persisted?.['errorMessage']).not.toContain('top-secret-key-999');

      // Preserve create-only behavior: mutating marker & re-recording must NOT overwrite existing doc
      store.seed(`deadLetterJobs/${entry?.id}`, {
        ...persisted,
        originalPreserved: true,
      });
      await dlq.recordIfFinalFailure(
        QueueName.ROSTER_IMPORTS,
        {
          id: 'job-dlq-recover',
          name: 'import-csv',
          attemptsMade: 3,
          opts: { attempts: 3 },
          data: { tenantId: 't1', correlationId: 'corr-dlq' },
        } as unknown as Job<unknown>,
        new Error('Second attempt different error'),
      );
      expect(
        store.docs.get(`deadLetterJobs/${entry?.id}`)?.['originalPreserved'],
      ).toBe(true);
    } finally {
      await rm(spoolDir, { recursive: true, force: true });
    }
  });

  it('prevents stale alert workers with expired leases from overwriting newer PROCESSING or COMPLETED state', async () => {
    const store = new InMemoryFirestore();
    store.seed('tenants/t1', { name: 'Lease College', plan: 'spark-free' });
    store.seed('tenants/t1/memberships/admin-u1', {
      userId: 'admin-u1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seed('users/admin-u1', {
      email: 'admin@lease.edu',
      status: AccountStatus.ACTIVE,
    });

    const alertId = buildUsageAlertId('t1', '2026-12', 'submissions', 85);
    const alertPath = `usageThresholdAlerts/${alertId}`;

    let releaseWorker1Email!: () => void;
    const worker1EmailStarted = new Promise<void>((resolveStarted) => {
      releaseWorker1Email = resolveStarted;
    });
    let resolveWorker1Email!: (err?: Error) => void;
    const worker1Enqueue = vi.fn(() => {
      releaseWorker1Email();
      return new Promise<void>((res, rej) => {
        resolveWorker1Email = (err?: Error) => {
          if (err) {
            rej(err);
          } else {
            res();
          }
        };
      });
    });

    const payload = {
      operation: 'threshold-alert' as const,
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions' as const,
      thresholdPercent: 85 as const,
      currentValue: 4250,
      limitValue: 5000,
      correlationId: 'corr-lease',
      idempotencyKey: 'idem-lease',
    };

    // Worker 1 acquires a short 10ms lease and stalls in enqueueEmail
    const worker1Promise = processUsageMeteringJob(payload, {
      db: store.asFirestore(),
      enqueueEmail: worker1Enqueue,
      leaseDurationMs: 10,
    });
    await worker1EmailStarted;

    const owner1 = store.docs.get(alertPath)?.['leaseOwner'];
    expect(typeof owner1).toBe('string');

    // Wait past Worker 1's 10ms lease expiry, then Worker 2 takes over cleanly and completes
    await new Promise((r) => setTimeout(r, 25));
    const worker2Enqueue = vi.fn().mockResolvedValue(undefined);
    const worker2Res = await processUsageMeteringJob(payload, {
      db: store.asFirestore(),
      enqueueEmail: worker2Enqueue,
      leaseDurationMs: 60_000,
    });
    expect(worker2Res.deduplicated).toBe(false);
    expect(store.docs.get(alertPath)?.['status']).toBe('COMPLETED');

    // Stale Worker 1 finishes -> throws AlertLeaseLostError and NEVER overwrites COMPLETED
    resolveWorker1Email();
    await expect(worker1Promise).rejects.toThrow(AlertLeaseLostError);
    expect(store.docs.get(alertPath)?.['status']).toBe('COMPLETED');

    // Also test stale Worker 1 failing AFTER Worker 2 holds an active PROCESSING lease
    store.seed(alertPath, {
      id: alertId,
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions',
      thresholdPercent: 85,
      currentValue: 4250,
      limitValue: 5000,
      idempotencyKey: 'idem-lease',
      status: 'PENDING',
      attempts: 0,
    });

    let markW1Paused!: () => void;
    const w1Paused = new Promise<void>((res) => {
      markW1Paused = res;
    });
    let failW1!: () => void;
    const w1FailPromise = processUsageMeteringJob(payload, {
      db: store.asFirestore(),
      enqueueEmail: () => {
        markW1Paused();
        return new Promise<void>((_res, rej) => {
          failW1 = () => {
            rej(new Error('stale worker transient error'));
          };
        });
      },
      leaseDurationMs: 10,
    });
    await w1Paused;

    await new Promise((r) => setTimeout(r, 25));
    // Worker 3 takes over and keeps an active PROCESSING lease
    let markW3Paused!: () => void;
    const w3Paused = new Promise<void>((res) => {
      markW3Paused = res;
    });
    let finishW3!: () => void;
    const w3Promise = processUsageMeteringJob(payload, {
      db: store.asFirestore(),
      enqueueEmail: () => {
        markW3Paused();
        return new Promise<void>((res) => {
          finishW3 = res;
        });
      },
      leaseDurationMs: 60_000,
    });
    await w3Paused;

    const owner3 = store.docs.get(alertPath)?.['leaseOwner'];
    expect(owner3).not.toBe(owner1);

    // Stale Worker 1 fails -> MUST NOT reset Worker 3's PROCESSING lease back to PENDING!
    failW1();
    await expect(w1FailPromise).rejects.toThrow('stale worker transient error');
    expect(store.docs.get(alertPath)?.['status']).toBe('PROCESSING');
    expect(store.docs.get(alertPath)?.['leaseOwner']).toBe(owner3);

    finishW3();
    await w3Promise;
    expect(store.docs.get(alertPath)?.['status']).toBe('COMPLETED');
  });

  it('prevents stale relay owners from overwriting COMPLETED or newer RELAYING outbox state and guards concurrent relays', async () => {
    const store = new InMemoryFirestore();
    store.seed('usageThresholdOutbox/out-race', {
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions',
      thresholdPercent: 85,
      currentValue: 4250,
      limitValue: 5000,
      status: 'PENDING',
      attempts: 0,
      correlationId: 'corr-r',
      idempotencyKey: 'usage-threshold:out-race',
    });

    // Concurrent relay attempts race on PENDING -> exactly one claims and enqueues
    const concurrentEnqueue = vi.fn().mockResolvedValue(undefined);
    const [c1, c2] = await Promise.all([
      relayPendingUsageOutbox({
        db: store.asFirestore(),
        enqueueUsageAlert: concurrentEnqueue,
      }),
      relayPendingUsageOutbox({
        db: store.asFirestore(),
        enqueueUsageAlert: concurrentEnqueue,
      }),
    ]);
    expect(c1 + c2).toBe(1);
    expect(concurrentEnqueue).toHaveBeenCalledTimes(1);
    expect(
      store.docs.get('usageThresholdOutbox/out-race')?.['status'],
    ).toBe('DISPATCHED');

    // Now test expired relay lease where alert already completed before stale relay finishes
    store.seed('usageThresholdOutbox/out-stale', {
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'aiRequests',
      thresholdPercent: 70,
      currentValue: 700,
      limitValue: 1000,
      status: 'PENDING',
      attempts: 0,
      correlationId: 'corr-s',
      idempotencyKey: 'usage-threshold:out-stale',
    });

    let markRelay1Started!: () => void;
    const relay1Started = new Promise<void>((res) => {
      markRelay1Started = res;
    });
    let resolveRelay1!: () => void;
    const relay1Promise = relayPendingUsageOutbox({
      db: store.asFirestore(),
      relayLeaseMs: 10,
      enqueueUsageAlert: () => {
        markRelay1Started();
        return new Promise<void>((res) => {
          resolveRelay1 = res;
        });
      },
    });
    await relay1Started;

    // Lease expires and newer relay + worker complete the outbox doc
    await new Promise((r) => setTimeout(r, 25));
    store.seed('usageThresholdOutbox/out-stale', {
      ...store.docs.get('usageThresholdOutbox/out-stale'),
      status: 'COMPLETED',
      relayLeaseOwner: null,
      relayLeaseExpiresAtMs: 0,
    });

    // Stale Relay 1 finishes enqueue -> MUST NOT overwrite COMPLETED with DISPATCHED!
    resolveRelay1();
    await relay1Promise;
    expect(
      store.docs.get('usageThresholdOutbox/out-stale')?.['status'],
    ).toBe('COMPLETED');
  });

  it('recovers a DISPATCHED job that failed all retries without duplicate notifications or emails', async () => {
    const store = new InMemoryFirestore();
    const outboxId = buildUsageAlertId('t1', '2026-12', 'submissions', 100);
    store.seed('tenants/t1', { name: 'Recovery College', plan: 'spark-free' });
    store.seed('tenants/t1/memberships/admin-u1', {
      userId: 'admin-u1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seed('users/admin-u1', {
      email: 'admin@recovery.edu',
      status: AccountStatus.ACTIVE,
    });
    store.seed(`usageThresholdOutbox/${outboxId}`, {
      id: outboxId,
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions',
      thresholdPercent: 100,
      currentValue: 5000,
      limitValue: 5000,
      status: 'DISPATCHED',
      attempts: 1,
      dispatchedAtMs: Date.now() - 120_000,
      correlationId: 'corr-rec',
      idempotencyKey: `usage-threshold:${outboxId}`,
    });

    const emailIdsSent = new Set<string>();
    const enqueueEmail = vi
      .fn<(email: { idempotencyKey: string }) => Promise<void>>()
      // First job fails after notification was created
      .mockRejectedValueOnce(new Error('BullMQ email queue temporary failure'))
      .mockImplementation((email) => {
        emailIdsSent.add(email.idempotencyKey);
        return Promise.resolve();
      });

    // Step 1: Initial dispatched BullMQ job fails all retries -> alert returns to PENDING, outbox still DISPATCHED
    await expect(
      processUsageMeteringJob(
        {
          operation: 'threshold-alert',
          tenantId: 't1',
          periodKey: '2026-12',
          resourceType: 'submissions',
          thresholdPercent: 100,
          currentValue: 5000,
          limitValue: 5000,
          correlationId: 'corr-rec',
          idempotencyKey: `usage-threshold:${outboxId}`,
        },
        { db: store.asFirestore(), enqueueEmail },
      ),
    ).rejects.toThrow('BullMQ email queue temporary failure');

    expect(
      store.docs.get(`usageThresholdAlerts/${outboxId}`)?.['status'],
    ).toBe('PENDING');
    expect(
      store.docs.get(`usageThresholdOutbox/${outboxId}`)?.['status'],
    ).toBe('DISPATCHED');

    // Step 2: Recovery relay runs with no new usage event, discovers PENDING alert under DISPATCHED outbox, and enqueues epoch 2
    const recoveredJobs: Array<{
      payload: unknown;
      outboxId: string;
      attemptEpoch: number;
      jobId: string;
    }> = [];
    const relayed = await relayPendingUsageOutbox({
      db: store.asFirestore(),
      enqueueUsageAlert: (payload, id, attemptEpoch) => {
        recoveredJobs.push({
          payload,
          outboxId: id,
          attemptEpoch,
          jobId: buildUsageAlertJobId(id, attemptEpoch),
        });
        return Promise.resolve();
      },
    });

    expect(relayed).toBe(1);
    expect(recoveredJobs).toHaveLength(1);
    expect(recoveredJobs[0]?.attemptEpoch).toBe(2);
    expect(recoveredJobs[0]?.jobId).not.toBe(buildUsageAlertJobId(outboxId, 1));
    expect(recoveredJobs[0]?.jobId).toMatch(/^usage-alert-[0-9a-f]{64}$/);

    // Step 3: Worker executes recovered job -> no duplicate notification, email enqueued once, both alert & outbox COMPLETED
    const recoveredResult = await processUsageMeteringJob(
      recoveredJobs[0]?.payload,
      { db: store.asFirestore(), enqueueEmail },
    );
    expect(recoveredResult.deduplicated).toBe(false);
    expect(recoveredResult.notificationsCreated).toBe(0); // already created before failure
    expect(recoveredResult.emailQueued).toBe(true);
    expect(emailIdsSent.size).toBe(1);
    expect(
      Array.from(store.docs.keys()).filter((k) => k.startsWith('notifications/')),
    ).toHaveLength(1);
    expect(
      store.docs.get(`usageThresholdAlerts/${outboxId}`)?.['status'],
    ).toBe('COMPLETED');
    expect(
      store.docs.get(`usageThresholdOutbox/${outboxId}`)?.['status'],
    ).toBe('COMPLETED');

    // Subsequent relay & tenantUsage check: zero further dispatches and zero tenantUsage writes
    const relayedAfterComplete = await relayPendingUsageOutbox({
      db: store.asFirestore(),
      enqueueUsageAlert: () => Promise.resolve(),
    });
    expect(relayedAfterComplete).toBe(0);
    expect(
      store.writesByPath.filter((p) => p.startsWith('tenantUsage/')),
    ).toHaveLength(0);
  });

  it('recovers an expired PROCESSING alert when usageThresholdOutbox is missing, while skipping active leases', async () => {
    const store = new InMemoryFirestore();
    const expiredAlertId = buildUsageAlertId('t1', '2026-12', 'submissions', 70);
    const activeAlertId = buildUsageAlertId('t1', '2026-12', 'aiRequests', 85);

    store.seed('tenants/t1', { name: 'Orphan Alert College', plan: 'spark-free' });
    store.seed('tenants/t1/memberships/admin-u1', {
      userId: 'admin-u1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seed('users/admin-u1', {
      email: 'admin@orphan.edu',
      status: AccountStatus.ACTIVE,
    });

    // Expired PROCESSING alert with NO usageThresholdOutbox document
    store.seed(`usageThresholdAlerts/${expiredAlertId}`, {
      id: expiredAlertId,
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'submissions',
      thresholdPercent: 70,
      currentValue: 3500,
      limitValue: 5000,
      idempotencyKey: `usage-threshold:${expiredAlertId}`,
      status: 'PROCESSING',
      leaseOwner: 'crashed-worker-1',
      leaseExpiresAtMs: Date.now() - 10_000,
      attempts: 1,
    });

    // Active PROCESSING alert with NO usageThresholdOutbox document (must NOT be recovered)
    store.seed(`usageThresholdAlerts/${activeAlertId}`, {
      id: activeAlertId,
      tenantId: 't1',
      periodKey: '2026-12',
      resourceType: 'aiRequests',
      thresholdPercent: 85,
      currentValue: 850,
      limitValue: 1000,
      idempotencyKey: `usage-threshold:${activeAlertId}`,
      status: 'PROCESSING',
      leaseOwner: 'healthy-worker-2',
      leaseExpiresAtMs: Date.now() + 60_000,
      attempts: 1,
    });

    const enqueuedPayloads: Array<{
      payload: unknown;
      outboxId: string;
      attemptEpoch: number;
    }> = [];

    const relayed = await relayPendingUsageOutbox({
      db: store.asFirestore(),
      enqueueUsageAlert: (payload, outboxId, attemptEpoch) => {
        enqueuedPayloads.push({ payload, outboxId, attemptEpoch });
        return Promise.resolve();
      },
    });

    expect(relayed).toBe(1);
    expect(enqueuedPayloads).toHaveLength(1);
    expect(enqueuedPayloads[0]?.outboxId).toBe(expiredAlertId);
    expect(
      store.docs.get(`usageThresholdOutbox/${expiredAlertId}`)?.['status'],
    ).toBe('DISPATCHED');
    expect(
      store.docs.has(`usageThresholdOutbox/${activeAlertId}`),
    ).toBe(false);
    expect(
      store.docs.get(`usageThresholdAlerts/${activeAlertId}`)?.['leaseOwner'],
    ).toBe('healthy-worker-2');

    // Execute recovered job and verify completion without duplicate notifications
    const enqueueEmail = vi.fn().mockResolvedValue(undefined);
    const res = await processUsageMeteringJob(enqueuedPayloads[0]?.payload, {
      db: store.asFirestore(),
      enqueueEmail,
    });
    expect(res.deduplicated).toBe(false);
    expect(res.notificationsCreated).toBe(1);
    expect(res.emailQueued).toBe(true);
    expect(
      store.docs.get(`usageThresholdAlerts/${expiredAlertId}`)?.['status'],
    ).toBe('COMPLETED');
    expect(
      store.docs.get(`usageThresholdOutbox/${expiredAlertId}`)?.['status'],
    ).toBe('COMPLETED');
    expect(
      store.writesByPath.filter((p) => p.startsWith('tenantUsage/')),
    ).toHaveLength(0);
  });

  it('paginates recovery queries safely beyond 50 records and skips fresh/completed/actively leased entries', async () => {
    const store = new InMemoryFirestore();

    // Seed 65 PENDING outbox records (> 50 default limit)
    for (let i = 1; i <= 65; i += 1) {
      const id = `out-pending-${String(i).padStart(3, '0')}`;
      store.seed(`usageThresholdOutbox/${id}`, {
        id,
        tenantId: `tenant-${i}`,
        periodKey: '2026-12',
        resourceType: 'submissions',
        thresholdPercent: 70,
        currentValue: 3500,
        limitValue: 5000,
        status: 'PENDING',
        attempts: 0,
        correlationId: `corr-${id}`,
        idempotencyKey: `usage-threshold:${id}`,
      });
    }

    // Seed 60 fresh DISPATCHED records (must NOT be re-dispatched)
    for (let i = 1; i <= 60; i += 1) {
      const id = `out-fresh-${String(i).padStart(3, '0')}`;
      store.seed(`usageThresholdOutbox/${id}`, {
        id,
        tenantId: `tenant-fresh-${i}`,
        periodKey: '2026-12',
        resourceType: 'submissions',
        thresholdPercent: 85,
        currentValue: 4250,
        limitValue: 5000,
        status: 'DISPATCHED',
        dispatchedAtMs: Date.now(),
        attempts: 1,
        correlationId: `corr-${id}`,
        idempotencyKey: `usage-threshold:${id}`,
      });
    }

    // Seed 55 COMPLETED records (must NOT be re-dispatched)
    for (let i = 1; i <= 55; i += 1) {
      const id = `out-done-${String(i).padStart(3, '0')}`;
      store.seed(`usageThresholdOutbox/${id}`, {
        id,
        tenantId: `tenant-done-${i}`,
        periodKey: '2026-12',
        resourceType: 'aiRequests',
        thresholdPercent: 100,
        currentValue: 1000,
        limitValue: 1000,
        status: 'COMPLETED',
        attempts: 1,
      });
    }

    const dispatchedIds: string[] = [];
    const dispatchedJobIds = new Set<string>();

    const relayed = await relayPendingUsageOutbox({
      db: store.asFirestore(),
      limit: 25,
      maxBatches: 10,
      enqueueUsageAlert: (_payload, outboxId, attemptEpoch) => {
        dispatchedIds.push(outboxId);
        dispatchedJobIds.add(buildUsageAlertJobId(outboxId, attemptEpoch));
        return Promise.resolve();
      },
    });

    expect(relayed).toBe(65);
    expect(dispatchedIds).toHaveLength(65);
    expect(dispatchedJobIds.size).toBe(65);
    expect(dispatchedIds[0]).toBe('out-pending-001');
    expect(dispatchedIds[64]).toBe('out-pending-065');
    expect(
      store.docs.get('usageThresholdOutbox/out-fresh-001')?.['status'],
    ).toBe('DISPATCHED');
    expect(
      store.docs.get('usageThresholdOutbox/out-done-001')?.['status'],
    ).toBe('COMPLETED');
    expect(
      store.writesByPath.filter((p) => p.startsWith('tenantUsage/')),
    ).toHaveLength(0);
  });

  it('waits for pending dead-letter persistence and spool fallback during graceful shutdown without unhandled rejections', async () => {
    const spoolDir = await mkdtemp(path.join(os.tmpdir(), 'funcode-dl-shutdown-'));
    try {
      // 1. Pending Firestore write completes before close() resolves
      let releaseFirestoreWrite!: () => void;
      const writeGate = new Promise<void>((resolve) => {
        releaseFirestoreWrite = resolve;
      });
      const persistedIds: string[] = [];
      const gatedDb = {
        collection: (name: string) => ({
          doc: (id: string) => ({ path: `${name}/${id}`, id }),
        }),
        runTransaction: async <T>(
          fn: (tx: admin.firestore.Transaction) => Promise<T>,
        ): Promise<T> => {
          const tx = {
            get: () => Promise.resolve({ exists: false, data: () => undefined }),
            set: (ref: { id: string }) => {
              persistedIds.push(ref.id);
              return tx;
            },
          } as unknown as admin.firestore.Transaction;
          await writeGate;
          const res = await fn(tx);
          return res;
        },
      } as unknown as admin.firestore.Firestore;

      const bundle1 = createBackgroundWorker({
        config: {
          redisUrl: 'redis://localhost:6379',
          concurrency: 1,
          storageAdapter: 'local',
          storageLocalDir: spoolDir,
          firebaseProjectId: 'test',
          firebaseStorageBucket: 'test',
          emailAdapter: 'console',
          emailFrom: 'noreply@test.local',
          smtpHost: '',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: '',
          smtpPass: '',
          shutdownTimeoutMs: 5000,
          recoveryIntervalMs: 0,
          deadLetterSpoolDir: spoolDir,
          rosterMaxBytes: 1024,
          rosterMaxRows: 10,
        },
        connection: {
          status: 'ready',
          quit: vi.fn().mockResolvedValue('OK'),
          disconnect: vi.fn(),
        } as unknown as Redis,
        getDb: () => gatedDb,
      });

      const emailWorkerEntry = constructedWorkers.find(
        (w) => w.queueName === (QueueName.EMAIL_NOTIFICATIONS as string),
      );
      const failedHandler = emailWorkerEntry?.handlers.get('failed');
      expect(failedHandler).toBeDefined();

      failedHandler?.(
        {
          id: 'job-dl-shutdown-1',
          name: 'email',
          attemptsMade: 3,
          opts: { attempts: 3 },
          data: { tenantId: 't1', correlationId: 'c1' },
        },
        new Error('Final SMTP failure'),
      );

      let closed = false;
      const closePromise = bundle1.close().then(() => {
        closed = true;
      });

      await new Promise((r) => setTimeout(r, 20));
      expect(closed).toBe(false);
      expect(persistedIds).toHaveLength(0);

      releaseFirestoreWrite();
      await closePromise;
      expect(closed).toBe(true);
      expect(persistedIds).toHaveLength(1);

      // 2. Firestore failure falls back to recovery-spool before close() finishes
      constructedWorkers.length = 0;
      const failingDb = {
        collection: (name: string) => ({
          doc: (id: string) => ({ path: `${name}/${id}`, id }),
        }),
        runTransaction: () => Promise.reject(new Error('Firestore offline')),
      } as unknown as admin.firestore.Firestore;

      const bundle2 = createBackgroundWorker({
        config: {
          redisUrl: 'redis://localhost:6379',
          concurrency: 1,
          storageAdapter: 'local',
          storageLocalDir: spoolDir,
          firebaseProjectId: 'test',
          firebaseStorageBucket: 'test',
          emailAdapter: 'console',
          emailFrom: 'noreply@test.local',
          smtpHost: '',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: '',
          smtpPass: '',
          shutdownTimeoutMs: 5000,
          recoveryIntervalMs: 0,
          deadLetterSpoolDir: spoolDir,
          rosterMaxBytes: 1024,
          rosterMaxRows: 10,
        },
        connection: {
          status: 'ready',
          quit: vi.fn().mockResolvedValue('OK'),
          disconnect: vi.fn(),
        } as unknown as Redis,
        getDb: () => failingDb,
      });

      const worker2 = constructedWorkers.find(
        (w) => w.queueName === (QueueName.EMAIL_NOTIFICATIONS as string),
      );
      worker2?.handlers.get('failed')?.(
        {
          id: 'job-dl-spool-1',
          name: 'email',
          attemptsMade: 3,
          opts: { attempts: 3 },
          data: { tenantId: 't1', correlationId: 'c2' },
        },
        new Error('SMTP down'),
      );

      await bundle2.close();
      const spooledFiles = await readdir(spoolDir);
      expect(spooledFiles.some((f) => f.endsWith('.json'))).toBe(true);

      // 3. Shutdown timeout bounds unresolved dead-letter writes; no unhandled rejection on total failure
      constructedWorkers.length = 0;
      const hangingDb = {
        collection: (name: string) => ({
          doc: (id: string) => ({ path: `${name}/${id}`, id }),
        }),
        runTransaction: () => new Promise<void>(() => undefined),
      } as unknown as admin.firestore.Firestore;

      const disconnectMock = vi.fn();
      const bundle3 = createBackgroundWorker({
        config: {
          redisUrl: 'redis://localhost:6379',
          concurrency: 1,
          storageAdapter: 'local',
          storageLocalDir: spoolDir,
          firebaseProjectId: 'test',
          firebaseStorageBucket: 'test',
          emailAdapter: 'console',
          emailFrom: 'noreply@test.local',
          smtpHost: '',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: '',
          smtpPass: '',
          shutdownTimeoutMs: 50,
          recoveryIntervalMs: 0,
          deadLetterSpoolDir: spoolDir,
          rosterMaxBytes: 1024,
          rosterMaxRows: 10,
        },
        connection: {
          status: 'ready',
          quit: vi.fn().mockResolvedValue('OK'),
          disconnect: disconnectMock,
        } as unknown as Redis,
        getDb: () => hangingDb,
      });

      const worker3 = constructedWorkers.find(
        (w) => w.queueName === (QueueName.EMAIL_NOTIFICATIONS as string),
      );
      worker3?.handlers.get('failed')?.(
        {
          id: 'job-dl-hang-1',
          name: 'email',
          attemptsMade: 3,
          opts: { attempts: 3 },
          data: { tenantId: 't1', correlationId: 'c3' },
        },
        new Error('Timeout test'),
      );

      await bundle3.close();
      expect(disconnectMock).toHaveBeenCalledTimes(1);

      // 4. Rejecting recordIfFinalFailure produces no unhandled rejection
      constructedWorkers.length = 0;
      const errSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      const bundle4 = createBackgroundWorker({
        config: {
          redisUrl: 'redis://localhost:6379',
          concurrency: 1,
          storageAdapter: 'local',
          storageLocalDir: spoolDir,
          firebaseProjectId: 'test',
          firebaseStorageBucket: 'test',
          emailAdapter: 'console',
          emailFrom: 'noreply@test.local',
          smtpHost: '',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: '',
          smtpPass: '',
          shutdownTimeoutMs: 5000,
          recoveryIntervalMs: 0,
          deadLetterSpoolDir: spoolDir,
          rosterMaxBytes: 1024,
          rosterMaxRows: 10,
        },
        connection: {
          status: 'ready',
          quit: vi.fn().mockResolvedValue('OK'),
          disconnect: vi.fn(),
        } as unknown as Redis,
        getDb: () => failingDb,
      });
      vi.spyOn(
        bundle4.deadLetterService,
        'recordIfFinalFailure',
      ).mockRejectedValueOnce(new Error('Disk and Firestore both failed'));

      const worker4 = constructedWorkers.find(
        (w) => w.queueName === (QueueName.EMAIL_NOTIFICATIONS as string),
      );
      worker4?.handlers.get('failed')?.(
        {
          id: 'job-dl-reject-1',
          name: 'email',
          attemptsMade: 3,
          opts: { attempts: 3 },
          data: { tenantId: 't1', correlationId: 'c4' },
        },
        new Error('Total failure'),
      );

      await bundle4.close();
      expect(
        errSpy.mock.calls.some((c) =>
          String(c[0]).includes('Dead-letter persistence error'),
        ),
      ).toBe(true);
      errSpy.mockRestore();
    } finally {
      await rm(spoolDir, { recursive: true, force: true });
    }
  });

  it('sanitizes Bearer tokens, JWTs, URL credentials, secret key-values, and non-Error values while preserving harmless errors', () => {
    expect(
      sanitizeErrorMessage(
        new Error('Auth failed with Bearer ya29.secret_token_12345'),
      ),
    ).toBe('Auth failed with Bearer [REDACTED]');

    expect(
      sanitizeErrorMessage(
        new Error(
          'Token rejected: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1MSJ9.sig123',
        ),
      ),
    ).toBe('Token rejected: [REDACTED_JWT]');

    expect(
      sanitizeErrorMessage(
        new Error('ECONNREFUSED redis://:redisSecret@redis.internal:6379'),
      ),
    ).toBe('ECONNREFUSED redis://:[REDACTED]@redis.internal:6379');

    expect(
      sanitizeErrorMessage(
        new Error('SMTP failed smtp://mailer:smtpPass99@smtp.example.com:587'),
      ),
    ).toBe('SMTP failed smtp://mailer:[REDACTED]@smtp.example.com:587');

    const kvSanitized = sanitizeErrorMessage(
      new Error(
        'Config error password="my pass" token=tok123 secret:sec456 apiKey=key789 authorization=BasicAbc smtp_pass=pw999',
      ),
    );
    expect(kvSanitized).not.toContain('my pass');
    expect(kvSanitized).not.toContain('tok123');
    expect(kvSanitized).not.toContain('sec456');
    expect(kvSanitized).not.toContain('key789');
    expect(kvSanitized).not.toContain('BasicAbc');
    expect(kvSanitized).not.toContain('pw999');

    expect(sanitizeErrorMessage('Raw string with Bearer secret-abc')).toBe(
      'Raw string with Bearer [REDACTED]',
    );
    expect(
      sanitizeErrorMessage({ message: 'Obj error apiKey=secret-xyz' }),
    ).toBe('Obj error apiKey=[REDACTED]');
    expect(sanitizeErrorMessage(42)).toBe('42');
    expect(sanitizeErrorMessage(null)).toBe('null');

    expect(
      sanitizeErrorMessage(
        new Error('SMTP connection timed out after 5000ms for job 42'),
      ),
    ).toBe('SMTP connection timed out after 5000ms for job 42');
  });

  it('selects FirebaseBackgroundStorageAdapter for STORAGE_ADAPTER=firebase with compatible bucket and certificate key', async () => {
    const prevCreds = process.env['GOOGLE_APPLICATION_CREDENTIALS'];
    const prevEmail = process.env['FIREBASE_CLIENT_EMAIL'];
    const prevKey = process.env['FIREBASE_PRIVATE_KEY'];
    const prevEmulator = process.env['FIRESTORE_EMULATOR_HOST'];
    try {
      delete process.env['FIREBASE_CLIENT_EMAIL'];
      delete process.env['FIREBASE_PRIVATE_KEY'];
      delete process.env['FIRESTORE_EMULATOR_HOST'];
      process.env['GOOGLE_APPLICATION_CREDENTIALS'] = '/etc/secrets/firebase-sa.json';
      const appDefaultSpy = vi
        .spyOn(admin.credential, 'applicationDefault')
        .mockReturnValue({} as admin.credential.Credential);
      vi.spyOn(admin, 'initializeApp').mockReturnValue(
        { name: '[DEFAULT]' } as admin.app.App,
      );

      const saveMock = vi.fn(() => Promise.resolve(undefined));
      const fileMock = vi.fn(() => ({ save: saveMock }));
      const bucketMock = vi.fn(() => ({ file: fileMock }));
      vi.spyOn(admin, 'storage').mockReturnValue({
        bucket: bucketMock,
      } as unknown as admin.storage.Storage);

      const adapter = createBackgroundStorageAdapter({
        redisUrl: 'redis://localhost:6379',
        concurrency: 1,
        storageAdapter: 'firebase',
        storageLocalDir: '/app/.local-storage',
        firebaseProjectId: 'fun-code-prod',
        firebaseStorageBucket: 'fun-code-prod-bucket',
        emailAdapter: 'console',
        emailFrom: 'noreply@funcode.local',
        smtpHost: '',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: '',
        smtpPass: '',
        shutdownTimeoutMs: 5000,
        recoveryIntervalMs: 0,
        deadLetterSpoolDir: '/app/.local-storage/dead-letter-spool',
        rosterMaxBytes: 1024,
        rosterMaxRows: 100,
      });
      expect(adapter).toBeInstanceOf(FirebaseBackgroundStorageAdapter);

      const result = await adapter.putObject({
        key: 'certificates/t1/cert-shared-1.pdf',
        body: Buffer.from('%PDF-shared'),
        contentType: 'application/pdf',
      });

      expect(appDefaultSpy).toHaveBeenCalledTimes(1);
      expect(bucketMock).toHaveBeenCalledWith('fun-code-prod-bucket');
      expect(fileMock).toHaveBeenCalledWith('certificates/t1/cert-shared-1.pdf');
      expect(saveMock).toHaveBeenCalledTimes(1);
      expect(result.key).toBe('certificates/t1/cert-shared-1.pdf');
    } finally {
      process.env['GOOGLE_APPLICATION_CREDENTIALS'] = prevCreds;
      process.env['FIREBASE_CLIENT_EMAIL'] = prevEmail;
      process.env['FIREBASE_PRIVATE_KEY'] = prevKey;
      process.env['FIRESTORE_EMULATOR_HOST'] = prevEmulator;
      vi.restoreAllMocks();
    }
  });

  it('processes producer-emitted QueueName.GROWTH_EVENTS jobs end-to-end into skill, student, and tenant snapshots without double-counting duplicates', async () => {
    const store = new InMemoryFirestore();
    store.seed('tenants/tenant-1', {
      id: 'tenant-1',
      name: 'Alpha Institute',
      status: TenantStatus.ACTIVE,
    });
    store.seed('tenants/tenant-1/students/user-1', {
      id: 'user-1',
      userId: 'user-1',
      status: AccountStatus.ACTIVE,
      displayName: 'Nadia',
      departmentId: 'dept-cs',
      batchId: 'batch-2026',
    });
    store.seed('problems/prob-1', {
      id: 'prob-1',
      difficulty: DifficultyLevel.MEDIUM,
      skills: ['trees-graphs'],
    });

    const mockRedis = {
      status: 'ready',
      quit: vi.fn().mockResolvedValue('OK'),
    } as unknown as Redis;

    const bundle = createBackgroundWorker({
      config: {
        ...getBackgroundWorkerConfig(),
        concurrency: 2,
        recoveryIntervalMs: 0,
      },
      connection: mockRedis,
      getDb: () => store.asFirestore(),
      storage: { putObject: vi.fn() },
      email: { sendEmail: vi.fn(), close: vi.fn().mockResolvedValue(undefined) },
    });

    const growthWorker = constructedWorkers.find(
      (w) => w.queueName === (QueueName.GROWTH_EVENTS as string),
    );
    expect(growthWorker).toBeDefined();

    // Exact validated payload shape produced by judge-worker BullMqGrowthEventPublisher
    const producedPayload = growthEventJobSchema.parse({
      submissionId: 'sub-qual-1',
      tenantId: 'tenant-1',
      userId: 'user-1',
      problemId: 'prob-1',
      problemVersionId: 'pv-1',
      verdict: Verdict.ACCEPTED,
      score: 100,
      passedCount: 4,
      totalCount: 4,
      completedAt: new Date().toISOString(),
      idempotencyKey: 'growth-tenant-1-sub-qual-1',
      eventType: 'submission.completed',
      language: 'python-3',
    });

    const job = {
      id: 'growth-tenant-1-sub-qual-1',
      data: producedPayload,
      attemptsMade: 0,
      opts: { attempts: 3 },
    } as unknown as Job<unknown>;

    const firstRes = (await growthWorker?.processor(job)) as {
      deduplicated: boolean;
      updatedSkillIds: string[];
    };
    expect(firstRes.deduplicated).toBe(false);
    expect(firstRes.updatedSkillIds).toEqual(['trees-graphs']);

    const skillSnap = store.docs.get(
      'users/user-1/skillSnapshots/trees-graphs',
    ) as Record<string, unknown>;
    expect(skillSnap['solvedCount']).toBe(1);
    expect(skillSnap['distinctMediumSolved']).toBe(1);

    const studentSnap = store.docs.get(
      'tenants/tenant-1/studentSnapshots/user-1',
    ) as Record<string, unknown>;
    expect(studentSnap['totalSubmissions']).toBe(1);
    expect(studentSnap['acceptedSubmissions']).toBe(1);

    const tenantOverview = store.docs.get(
      'tenants/tenant-1/analyticsSnapshots/overview',
    ) as Record<string, unknown>;
    expect(tenantOverview['totalStudents']).toBe(1);
    expect(tenantOverview['activeStudents']).toBe(1);
    expect(tenantOverview['totalSubmissionsProcessed']).toBe(1);
    expect(tenantOverview['acceptedSubmissionsProcessed']).toBe(1);

    // Duplicate delivery of the exact same QueueName.GROWTH_EVENTS job must not double-count
    const dupRes = (await growthWorker?.processor(job)) as {
      deduplicated: boolean;
    };
    expect(dupRes.deduplicated).toBe(true);

    const tenantAfterDup = store.docs.get(
      'tenants/tenant-1/analyticsSnapshots/overview',
    ) as Record<string, unknown>;
    expect(tenantAfterDup['totalSubmissionsProcessed']).toBe(1);
    expect(tenantAfterDup['acceptedSubmissionsProcessed']).toBe(1);

    await bundle.close();
  });

  it('recovers pending growthEventsOutbox entries and expires stale activeStudents during scheduled recovery tick', async () => {
    const store = new InMemoryFirestore();
    store.seed('tenants/t-tick', {
      id: 't-tick',
      name: 'Tick College',
      status: TenantStatus.ACTIVE,
    });
    store.seed('tenants/t-tick/students/stu-1', {
      id: 'stu-1',
      userId: 'stu-1',
      status: AccountStatus.ACTIVE,
      departmentId: 'cse',
      batchId: 'b26',
    });
    store.seed('tenants/t-tick/students/stu-2', {
      id: 'stu-2',
      userId: 'stu-2',
      status: AccountStatus.ACTIVE,
      departmentId: 'cse',
      batchId: 'b26',
    });
    store.seed('tenants/t-tick/analyticsSnapshots/overview', {
      id: 'overview',
      tenantId: 't-tick',
      tenantName: 'Tick College',
      totalStudents: 2,
      activeStudents: 1,
      totalSubmissionsProcessed: 1,
      acceptedSubmissionsProcessed: 1,
      departmentHeatmaps: {},
      batchHeatmaps: {},
      skillSummaryMap: {},
      skillGapHeatmap: [],
      weakSkills: [],
      assignmentCompletion: {
        completedCount: 0,
        totalAssignedCount: 0,
        completionRate: 0,
      },
      collegePerformanceIndex: {
        version: '1.0.0',
        normalizedScore: 70,
        eligible: true,
        minimumSampleSize: 1,
        actualSampleSize: 1,
        components: {
          avgSkill: 70,
          growth: 70,
          courseCompletion: 0,
          contest: 0,
          assessment: 0,
          participation: 50,
          consistency: 70,
        },
        weights: {
          avgSkill: 0.3,
          growth: 0.2,
          courseCompletion: 0.15,
          contest: 0.1,
          assessment: 0.1,
          participation: 0.1,
          consistency: 0.05,
        },
      },
      _activeStudentLastSeenAt: {
        'stu-stale-old': '2026-01-01T00:00:00.000Z',
      },
      _sums: {
        avgSkillSum: 50,
        growthSum: 50,
        courseCompletionSum: 0,
        contestSum: 0,
        assessmentSum: 0,
        consistencySum: 50,
        trackedStudentCount: 1,
      },
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    // Pending growthEventsOutbox entry left behind by judge-worker outage
    store.seed('submissions/sub-recover-1', {
      id: 'sub-recover-1',
      tenantId: 't-tick',
      status: 'COMPLETED',
      growthEventEnqueued: false,
    });
    store.seed('growthEventsOutbox/growth-t-tick-sub-recover-1', {
      id: 'growth-t-tick-sub-recover-1',
      tenantId: 't-tick',
      submissionId: 'sub-recover-1',
      status: 'PENDING',
      attempts: 1,
      payload: {
        submissionId: 'sub-recover-1',
        tenantId: 't-tick',
        userId: 'stu-1',
        problemId: 'prob-rec-1',
        problemVersionId: 'pv-1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 2,
        totalCount: 2,
        completedAt: new Date().toISOString(),
        idempotencyKey: 'growth-t-tick-sub-recover-1',
        eventType: 'submission.completed',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.EASY,
      },
    });

    const mockRedis = {
      status: 'ready',
      quit: vi.fn().mockResolvedValue('OK'),
    } as unknown as Redis;

    const bundle = createBackgroundWorker({
      config: {
        ...getBackgroundWorkerConfig(),
        concurrency: 1,
        recoveryIntervalMs: 0,
      },
      connection: mockRedis,
      getDb: () => store.asFirestore(),
      storage: { putObject: vi.fn() },
      email: { sendEmail: vi.fn(), close: vi.fn().mockResolvedValue(undefined) },
    });

    await bundle.runRecoveryTick();

    expect(
      store.docs.get('growthEventsOutbox/growth-t-tick-sub-recover-1')?.['status'],
    ).toBe('COMPLETED');
    expect(
      store.docs.get('submissions/sub-recover-1')?.['growthEventEnqueued'],
    ).toBe(true);

    const overviewAfterTick = store.docs.get(
      'tenants/t-tick/analyticsSnapshots/overview',
    ) as Record<string, unknown>;
    expect(overviewAfterTick['totalStudents']).toBe(2);
    expect(overviewAfterTick['activeStudents']).toBe(1);
    expect(
      (
        overviewAfterTick['_activeStudentLastSeenAt'] as Record<
          string,
          unknown
        >
      )['stu-stale-old'],
    ).toBeUndefined();

    await bundle.close();
  });
});
