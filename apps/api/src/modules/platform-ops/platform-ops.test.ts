import 'reflect-metadata';
import { Role } from '@fun-code/contracts';
import { BadRequestException, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreNotConfiguredError } from '../../common/firestore/firestore.errors';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { RedisService } from '../../common/redis/redis.service';
import { getCurrentUsagePeriodKey } from '../../config/plan-quotas';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import type { QueueService } from '../../queue/queue.service';
import { FirebaseAuthGuard } from '../identity-auth/guards/firebase-auth.guard';
import { TenantRbacGuard } from '../identity-auth/guards/tenant-rbac.guard';
import { AuditLogService } from './audit-log.service';
import { AuditLogsController } from './audit-logs.controller';
import { HealthController } from './health.controller';
import {
  buildUsageThresholdOutboxId,
  UsageMeteringService,
} from './usage-metering.service';

describe('PlatformOps (AuditLogService, UsageMeteringService, HealthController)', () => {
  it('writes immutable audit logs and enforces emergency access constraints', async () => {
    const writtenDocs = new Map<string, Record<string, unknown>>();
    const firestore = {
      serverTimestamp: () => new Date('2026-12-16T00:00:00.000Z'),
      collection: () => ({
        doc: (id?: string) => {
          const docId = id ?? `audit-${writtenDocs.size + 1}`;
          return {
            id: docId,
            set: (payload: Record<string, unknown>) => {
              writtenDocs.set(docId, payload);
              return Promise.resolve();
            },
          };
        },
      }),
    } as unknown as FirestoreService;

    const audit = new AuditLogService(firestore);

    const record = await audit.record({
      tenantId: 't1',
      actorId: 'u1',
      actorRole: Role.COLLEGE_ADMIN,
      action: 'ROLE_CHANGED',
      targetType: 'membership',
      targetId: 'u2',
      changes: { from: Role.STUDENT, to: Role.MENTOR },
    });

    expect(record.id).toBe('audit-1');
    expect(writtenDocs.get('audit-1')?.['action']).toBe('ROLE_CHANGED');

    // Emergency access requires reason >= 10 chars and bounded TTL
    await expect(
      audit.recordEmergencyAccess({
        tenantId: 't1',
        actorId: 'super-1',
        reason: 'short',
        ttlMinutes: 15,
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      audit.recordEmergencyAccess({
        tenantId: 't1',
        actorId: 'super-1',
        reason: 'Valid production incident investigation',
        ttlMinutes: 999,
      }),
    ).rejects.toThrow(BadRequestException);

    const emergency = await audit.recordEmergencyAccess({
      tenantId: 't1',
      actorId: 'super-1',
      reason: 'Valid production incident investigation',
      ttlMinutes: 30,
    });
    expect(emergency.action).toBe('EMERGENCY_SUPER_ADMIN_ACCESS');
  });

  it('deduplicates usage events by idempotencyKey and emits 70%, 85%, and 100% threshold alerts', async () => {
    const periodKey = getCurrentUsagePeriodKey();
    const docs = new Map<string, Record<string, unknown>>([
      ['tenants/t1', { plan: 'spark-free' }], // aiRequests limit = 1000
      [
        `tenantUsage/t1_${periodKey}`,
        {
          submissionsCount: 0,
          aiRequestsCount: 650,
          storageBytesUsed: 0,
          activeUsersCount: 0,
          computeSecondsUsed: 0,
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        },
      ],
    ]);

    const firestore = {
      serverTimestamp: () => new Date('2026-12-16T00:00:00.000Z'),
      normalizeTimestamp: (v: unknown) =>
        typeof v === 'string' ? v : '2026-12-16T00:00:00.000Z',
      collection: (name: string) => ({
        doc: (id: string) => ({ key: `${name}/${id}` }),
      }),
      runTransaction: async <T>(
        fn: (tx: admin.firestore.Transaction) => Promise<T>,
      ): Promise<T> => {
        const tx = {
          get: (ref: { key: string }) =>
            Promise.resolve({
              exists: docs.has(ref.key),
              data: () => docs.get(ref.key),
            }),
          set: (ref: { key: string }, data: Record<string, unknown>) => {
            docs.set(ref.key, data);
            return tx;
          },
        } as unknown as admin.firestore.Transaction;
        return fn(tx);
      },
    } as unknown as FirestoreService;

    const metering = new UsageMeteringService(firestore);

    // 650 -> 1000 crosses 70%, 85%, and 100%
    const first = await metering.recordUsage({
      tenantId: 't1',
      actorId: 'u1',
      usageType: 'aiRequests',
      quantity: 350,
      unit: 'requests',
      idempotencyKey: 'ai-batch-1',
    });

    expect(first.deduplicated).toBe(false);
    expect(first.usage.aiRequestsCount).toBe(1000);
    expect(first.alertsTriggered.map((a) => a.thresholdPercent)).toEqual([
      70, 85, 100,
    ]);

    // Replaying same idempotencyKey does not double-count
    const replay = await metering.recordUsage({
      tenantId: 't1',
      actorId: 'u1',
      usageType: 'aiRequests',
      quantity: 350,
      unit: 'requests',
      idempotencyKey: 'ai-batch-1',
    });
    expect(replay.deduplicated).toBe(true);
    expect(replay.usage.aiRequestsCount).toBe(1000);
    expect(replay.alertsTriggered).toEqual([]);
  });

  it('writes threshold outbox atomically inside transaction, enqueues outside transaction, and recovers via flushPendingThresholdOutbox on queue failure', async () => {
    const periodKey = getCurrentUsagePeriodKey();
    const docs = new Map<string, Record<string, unknown>>([
      ['tenants/t-outbox', { plan: 'spark-free' }], // submissions limit = 5000
      [
        `tenantUsage/t-outbox_${periodKey}`,
        {
          submissionsCount: 3400,
          aiRequestsCount: 0,
          storageBytesUsed: 0,
          activeUsersCount: 0,
          computeSecondsUsed: 0,
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        },
      ],
    ]);

    const addMock = vi
      .fn<(...args: unknown[]) => Promise<{ id: string }>>()
      .mockRejectedValueOnce(new Error('Redis temporarily unreachable'))
      .mockResolvedValue({ id: 'queued-alert-1' });

    let insideTransaction = false;
    const firestore = {
      serverTimestamp: () => new Date('2026-12-18T00:00:00.000Z'),
      normalizeTimestamp: (v: unknown) =>
        typeof v === 'string' ? v : '2026-12-18T00:00:00.000Z',
      collection: (name: string) => ({
        doc: (id: string) => ({
          key: `${name}/${id}`,
          set: (payload: Record<string, unknown>, opts?: { merge?: boolean }) => {
            const existing = opts?.merge ? (docs.get(`${name}/${id}`) ?? {}) : {};
            docs.set(`${name}/${id}`, { ...existing, ...payload });
            return Promise.resolve();
          },
        }),
        where: (_field: string, _op: string, val: unknown) => ({
          limit: () => ({
            get: () => {
              const matched = Array.from(docs.entries())
                .filter(
                  ([key, data]) =>
                    key.startsWith(`${name}/`) && data['status'] === val,
                )
                .map(([key, data]) => ({
                  id: key.slice(name.length + 1),
                  data: () => data,
                }));
              return Promise.resolve({ docs: matched });
            },
          }),
        }),
      }),
      runTransaction: async <T>(
        fn: (tx: admin.firestore.Transaction) => Promise<T>,
      ): Promise<T> => {
        insideTransaction = true;
        try {
          const tx = {
            get: (ref: { key: string }) =>
              Promise.resolve({
                exists: docs.has(ref.key),
                data: () => docs.get(ref.key),
              }),
            set: (
              ref: { key: string },
              data: Record<string, unknown>,
              opts?: { merge?: boolean },
            ) => {
              const existing = opts?.merge ? (docs.get(ref.key) ?? {}) : {};
              docs.set(ref.key, { ...existing, ...data });
              return tx;
            },
          } as unknown as admin.firestore.Transaction;
          return await fn(tx);
        } finally {
          insideTransaction = false;
        }
      },
    } as unknown as FirestoreService;

    const queueService = {
      usageMeteringQueue: {
        add: vi.fn((...args: unknown[]) => {
          expect(insideTransaction).toBe(false);
          return addMock(...args);
        }),
      },
    } as unknown as QueueService;

    const metering = new UsageMeteringService(firestore, queueService);

    // 3400 -> 3600 crosses 70% threshold; queue fails on first attempt without losing outbox doc
    const res = await metering.recordUsage({
      tenantId: 't-outbox',
      actorId: 'u1',
      usageType: 'submissions',
      quantity: 200,
      unit: 'submissions',
      idempotencyKey: 'sub-batch-1',
    });

    expect(res.alertsTriggered).toHaveLength(1);
    expect(res.alertsTriggered[0]?.thresholdPercent).toBe(70);

    const outboxId = buildUsageThresholdOutboxId(
      't-outbox',
      periodKey,
      'submissions',
      70,
    );
    const pendingDoc = docs.get(`usageThresholdOutbox/${outboxId}`);
    expect(pendingDoc?.['status']).toBe('PENDING');

    // Concurrent flush checks -> only 1 acquires lease; COMPLETED outbox is never overwritten with DISPATCHED
    const [flushed1, flushed2] = await Promise.all([
      metering.flushPendingThresholdOutbox(),
      metering.flushPendingThresholdOutbox(),
    ]);
    expect(flushed1 + flushed2).toBe(1);
    expect(
      docs.get(`usageThresholdOutbox/${outboxId}`)?.['status'],
    ).toBe('DISPATCHED');

    // Simulate outbox already COMPLETED while relay sees it -> never overwrites COMPLETED
    docs.set(`usageThresholdOutbox/${outboxId}`, {
      ...docs.get(`usageThresholdOutbox/${outboxId}`),
      status: 'COMPLETED',
    });
    const flushedAfterComplete = await metering.flushPendingThresholdOutbox();
    expect(flushedAfterComplete).toBe(0);
    expect(
      docs.get(`usageThresholdOutbox/${outboxId}`)?.['status'],
    ).toBe('COMPLETED');

    // Scheduled relay timer cleans up without throwing
    metering.onModuleInit();
    metering.onModuleDestroy();
  });

  it('reports Firestore and Redis health status without exposing secrets', async () => {
    const healthyFirestore = {
      getDb: () => ({ listCollections: vi.fn().mockResolvedValue([]) }),
    } as unknown as FirestoreService;
    const healthyRedis = {
      ping: vi.fn().mockResolvedValue(true),
    } as unknown as RedisService;

    const okController = new HealthController(healthyFirestore, healthyRedis);
    const okRes = await okController.getHealth();
    expect(okRes.status).toBe('ok');
    expect(okRes.checks).toEqual({ firestore: 'up', redis: 'up' });

    const unconfiguredFirestore = {
      getDb: () => {
        throw new FirestoreNotConfiguredError();
      },
    } as unknown as FirestoreService;
    const downRedis = {
      ping: vi.fn().mockResolvedValue(false),
    } as unknown as RedisService;

    const degradedController = new HealthController(
      unconfiguredFirestore,
      downRedis,
    );
    const degradedRes = await degradedController.getHealth();
    expect(degradedRes.status).toBe('degraded');
    expect(degradedRes.checks).toEqual({
      firestore: 'unconfigured',
      redis: 'down',
    });
  });

  it('enforces tenant isolation on AuditLogsController over HTTP', async () => {
    const docs = new Map<string, Map<string, Record<string, unknown>>>([
      ['tenants', new Map([['t-a', { id: 't-a', status: 'ACTIVE' }], ['t-b', { id: 't-b', status: 'ACTIVE' }]])],
      ['users', new Map([
        ['cadmin-a', { id: 'cadmin-a', email: 'ca@a.edu', displayName: 'CA', status: 'ACTIVE' }],
        ['padmin-1', { id: 'padmin-1', email: 'pa@io', displayName: 'PA', status: 'ACTIVE', globalRole: Role.PLATFORM_ADMIN }],
      ])],
      ['tenants/t-a/memberships', new Map([['cadmin-a', { id: 'cadmin-a', tenantId: 't-a', userId: 'cadmin-a', role: Role.COLLEGE_ADMIN, status: 'ACTIVE' }]])],
    ]);

    const fsService = {
      normalizeTimestamp: (v: unknown) => (typeof v === 'string' ? v : '2026-12-25T00:00:00.000Z'),
      collection: (name: string) => {
        const makeCol = (colPath: string) => ({
          doc: (id: string) => ({
            id,
            collection: (sub: string) => makeCol(`${colPath}/${id}/${sub}`),
            get: () => {
              const m = docs.get(colPath);
              return Promise.resolve({ exists: Boolean(m?.has(id)), id, data: () => m?.get(id) });
            },
          }),
        });
        return makeCol(name);
      },
    } as unknown as FirestoreService;

    const listMock = vi.fn().mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
    const auditService = { list: listMock, recordEmergencyAccess: vi.fn() } as unknown as AuditLogService;
    const reflector = new Reflector();
    const firebaseAdminMock = { getApp: () => ({ name: '[DEFAULT]' }) } as unknown as FirebaseAdminService;

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) => Promise.resolve({ uid: token.replace(/-jwt$/, '') })),
    } as unknown as admin.auth.Auth);

    @Module({
      controllers: [AuditLogsController],
      providers: [
        { provide: AuditLogService, useValue: auditService },
        { provide: AuditLogsController, useFactory: () => new AuditLogsController(auditService) },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: fsService },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        { provide: APP_GUARD, useFactory: () => new FirebaseAuthGuard(reflector, firebaseAdminMock, fsService) },
        { provide: APP_GUARD, useFactory: () => new TenantRbacGuard(reflector, fsService, auditService) },
      ],
    })
    class TestAuditHttpModule {}

    const app = await NestFactory.create(TestAuditHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const port = (app.getHttpServer() as { address: () => { port: number } }).address().port;
      const baseUrl = `http://127.0.0.1:${port}`;

      // Missing x-tenant-id for College Admin -> 403
      const noHeader = await fetch(`${baseUrl}/api/v1/audit-logs`, {
        headers: { Authorization: 'Bearer cadmin-a-jwt' },
      });
      expect(noHeader.status).toBe(403);

      // Cross-tenant query param -> 403
      const crossParam = await fetch(`${baseUrl}/api/v1/audit-logs?tenantId=t-b`, {
        headers: { Authorization: 'Bearer cadmin-a-jwt', 'x-tenant-id': 't-a' },
      });
      expect(crossParam.status).toBe(403);

      // Own tenant -> 200
      const ownRes = await fetch(`${baseUrl}/api/v1/audit-logs?tenantId=t-a`, {
        headers: { Authorization: 'Bearer cadmin-a-jwt', 'x-tenant-id': 't-a' },
      });
      expect(ownRes.status).toBe(200);

      // Global Platform Admin -> 200 without tenant membership
      const padminRes = await fetch(`${baseUrl}/api/v1/audit-logs?tenantId=t-b`, {
        headers: { Authorization: 'Bearer padmin-1-jwt' },
      });
      expect(padminRes.status).toBe(200);
      expect(listMock).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 't-b' }));
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);
});
