import { AccountStatus, Role, TenantStatus } from '@fun-code/contracts';
import { BadRequestException, HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { EmailPort } from '../../common/ports/email.port';
import { getCurrentUsagePeriodKey } from '../../config/plan-quotas';
import type { AuditLogService } from '../platform-ops/audit-log.service';
import { TenantQuotaService } from './tenant-quota.service';
import type { TenantsRepository } from './tenants.repository';
import { TenantsService } from './tenants.service';

describe('TenantsService & TenantQuotaService', () => {
  it('enforces server-side tenant quotas', async () => {
    const periodKey = getCurrentUsagePeriodKey();
    const usageDocs = new Map<string, Record<string, unknown>>([
      [
        `tenant-1_${periodKey}`,
        {
          submissionsCount: 5000,
          aiRequestsCount: 100,
          storageBytesUsed: 0,
          activeUsersCount: 10,
          computeSecondsUsed: 0,
        },
      ],
    ]);

    const firestore = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: () => {
            if (name === 'tenants') {
              return Promise.resolve({
                exists: id === 'tenant-1',
                data: () => ({ plan: 'spark-free' }),
              });
            }
            return Promise.resolve({
              exists: usageDocs.has(id),
              data: () => usageDocs.get(id),
            });
          },
        }),
      }),
      normalizeTimestamp: () => '2026-12-16T00:00:00.000Z',
    } as unknown as FirestoreService;

    const quotaService = new TenantQuotaService(firestore);

    await expect(
      quotaService.assertWithinQuota('tenant-1', 'aiRequests', 1),
    ).resolves.toBeUndefined();

    await expect(
      quotaService.assertWithinQuota('tenant-1', 'submissions', 1),
    ).rejects.toThrow(HttpException);
  });

  it('supports tenant activation, suspension, archival, restoration, and audited status changes', async () => {
    let storedStatus = TenantStatus.ACTIVE;

    const tenantsRepo = {
      findById: vi.fn((id: string) =>
        Promise.resolve({
          id,
          name: 'Demo College',
          slug: 'demo-college',
          status: storedStatus,
          plan: 'spark-free',
          settings: {},
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        }),
      ),
      update: vi.fn((id: string, patch: { status?: TenantStatus }) => {
        if (patch.status) {
          storedStatus = patch.status;
        }
        return Promise.resolve({
          id,
          name: 'Demo College',
          slug: 'demo-college',
          status: storedStatus,
          plan: 'spark-free',
          settings: {},
          createdAt: '2026-12-16T00:00:00.000Z',
          updatedAt: '2026-12-16T00:00:00.000Z',
        });
      }),
    } as unknown as TenantsRepository;

    const recordMock = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const auditLogService = {
      record: recordMock,
    } as unknown as AuditLogService;

    const service = new TenantsService(
      tenantsRepo,
      {} as unknown as TenantQuotaService,
      {} as unknown as FirestoreService,
      auditLogService,
      {} as unknown as EmailPort,
    );

    // Direct status change in PATCH rejected
    await expect(
      service.updateTenant('t1', 'u1', Role.SUPER_ADMIN, {
        status: TenantStatus.SUSPENDED,
      }),
    ).rejects.toThrow(BadRequestException);

    // ACTIVE -> SUSPENDED
    const suspended = await service.updateTenantStatus(
      't1',
      'u-super',
      Role.SUPER_ADMIN,
      { status: TenantStatus.SUSPENDED, reason: 'Overdue compliance review' },
    );
    expect(suspended.status).toBe(TenantStatus.SUSPENDED);

    // SUSPENDED -> ARCHIVED
    const archived = await service.updateTenantStatus(
      't1',
      'u-super',
      Role.SUPER_ADMIN,
      { status: TenantStatus.ARCHIVED, reason: 'Contract ended' },
    );
    expect(archived.status).toBe(TenantStatus.ARCHIVED);

    // ARCHIVED -> ACTIVE (restoration)
    const restored = await service.updateTenantStatus(
      't1',
      'u-super',
      Role.SUPER_ADMIN,
      { status: TenantStatus.ACTIVE, reason: 'Contract renewed' },
    );
    expect(restored.status).toBe(TenantStatus.ACTIVE);
    expect(recordMock).toHaveBeenCalledTimes(3);

    // No-op ACTIVE -> ACTIVE rejected
    await expect(
      service.updateTenantStatus('t1', 'u-super', Role.SUPER_ADMIN, {
        status: TenantStatus.ACTIVE,
        reason: 'Already active',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('checks quota and prevents role escalation on invitations', async () => {
    const assertWithinQuotaMock = vi.fn().mockResolvedValue(undefined);
    const quotaService = {
      assertWithinQuota: assertWithinQuotaMock,
    } as unknown as TenantQuotaService;

    const tenantsRepo = {
      findById: vi.fn().mockResolvedValue({
        id: 't1',
        name: 'College A',
        slug: 'college-a',
        status: TenantStatus.ACTIVE,
        plan: 'spark-free',
        settings: {},
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
      }),
    } as unknown as TenantsRepository;

    const membershipWrites: Array<Record<string, unknown>> = [];
    const firestore = {
      serverTimestamp: () => 'SERVER_TS',
      collection: (name: string) => ({
        where: () => ({
          limit: () => ({
            get: () => Promise.resolve({ docs: [] }),
          }),
        }),
        doc: () => ({
          set: vi.fn().mockResolvedValue(undefined),
          collection: () => ({
            doc: () => ({
              get: () => Promise.resolve({ exists: false }),
              set: (payload: Record<string, unknown>) => {
                if (name === 'tenants') {
                  membershipWrites.push(payload);
                }
                return Promise.resolve();
              },
            }),
          }),
        }),
      }),
    } as unknown as FirestoreService;

    const sendEmailMock = vi.fn().mockResolvedValue({
      messageId: 'm1',
      accepted: ['student@college.edu'],
      deliveredAt: '2026-12-16T00:00:00.000Z',
    });
    const emailPort = {
      sendEmail: sendEmailMock,
    } as unknown as EmailPort;

    const auditLogService = {
      record: vi.fn().mockResolvedValue({ id: 'audit-2' }),
    } as unknown as AuditLogService;

    const service = new TenantsService(
      tenantsRepo,
      quotaService,
      firestore,
      auditLogService,
      emailPort,
    );

    // College admin cannot invite SUPER_ADMIN
    await expect(
      service.inviteMember('t1', 'admin-1', Role.COLLEGE_ADMIN, {
        email: 'x@college.edu',
        role: Role.SUPER_ADMIN,
      }),
    ).rejects.toThrow();

    const invite = await service.inviteMember('t1', 'admin-1', Role.COLLEGE_ADMIN, {
      email: 'Student@College.edu',
      role: Role.STUDENT,
      department: 'CSE',
    });

    expect(assertWithinQuotaMock).toHaveBeenCalledWith(
      't1',
      'activeUsers',
      1,
    );
    expect(invite.membership.status).toBe(AccountStatus.INVITED);
    expect(invite.email).toBe('student@college.edu');
    expect(membershipWrites).toHaveLength(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });
});
