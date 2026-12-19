import { Role } from '@fun-code/contracts';
import { BadRequestException } from '@nestjs/common';
import type * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreNotConfiguredError } from '../../common/firestore/firestore.errors';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { RedisService } from '../../common/redis/redis.service';
import { getCurrentUsagePeriodKey } from '../../config/plan-quotas';
import type { QueueService } from '../../queue/queue.service';
import { AuditLogService } from './audit-log.service';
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
});
