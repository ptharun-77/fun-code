import { Role } from '@fun-code/contracts';
import { BadRequestException } from '@nestjs/common';
import type * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreNotConfiguredError } from '../../common/firestore/firestore.errors';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { RedisService } from '../../common/redis/redis.service';
import { getCurrentUsagePeriodKey } from '../../config/plan-quotas';
import { AuditLogService } from './audit-log.service';
import { HealthController } from './health.controller';
import { UsageMeteringService } from './usage-metering.service';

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
