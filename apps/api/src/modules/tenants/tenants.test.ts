import 'reflect-metadata';
import { AccountStatus, Role, TenantStatus } from '@fun-code/contracts';
import { BadRequestException, HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { EmailPort } from '../../common/ports/email.port';
import { getCurrentUsagePeriodKey } from '../../config/plan-quotas';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { TenantQuotaService } from './tenant-quota.service';
import { TenantsRepository } from './tenants.repository';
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
          collection: (sub: string) => ({
            doc: () => ({
              get: () => Promise.resolve({ exists: false }),
              set: (payload: Record<string, unknown>) => {
                if (name === 'tenants' && sub === 'memberships') {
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

  it('allows PLATFORM_ADMIN to suspend, inspect usage, and restore a suspended tenant over HTTP while keeping suspended tenants blocked for tenant users', async () => {
    const { Module } = await import('@nestjs/common');
    const { APP_GUARD, NestFactory, Reflector } = await import('@nestjs/core');
    const admin = await import('firebase-admin');
    const { FirebaseAuthGuard } = await import('../identity-auth/guards/firebase-auth.guard');
    const { TenantRbacGuard } = await import('../identity-auth/guards/tenant-rbac.guard');
    const { TenantsController } = await import('./tenants.controller');

    const docs = new Map<string, Map<string, Record<string, unknown>>>([
      ['tenants', new Map([['t1', { id: 't1', name: 'College One', slug: 't1', status: TenantStatus.ACTIVE, plan: 'spark-free', settings: {}, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }]])],
      ['users', new Map([
        ['padmin-1', { id: 'padmin-1', email: 'pa@io', displayName: 'PA', status: AccountStatus.ACTIVE, globalRole: Role.PLATFORM_ADMIN }],
        ['cadmin-1', { id: 'cadmin-1', email: 'ca@t1', displayName: 'CA', status: AccountStatus.ACTIVE }],
        ['cadmin-2', { id: 'cadmin-2', email: 'ca@t2', displayName: 'CA2', status: AccountStatus.ACTIVE }],
        ['student-1', { id: 'student-1', email: 'st@t1', displayName: 'Student', status: AccountStatus.ACTIVE }],
      ])],
      ['tenants/t1/memberships', new Map([
        ['cadmin-1', { id: 'cadmin-1', tenantId: 't1', userId: 'cadmin-1', role: Role.COLLEGE_ADMIN, status: AccountStatus.ACTIVE }],
        ['student-1', { id: 'student-1', tenantId: 't1', userId: 'student-1', role: Role.STUDENT, status: AccountStatus.ACTIVE }],
      ])],
      ['tenants/t2/memberships', new Map([
        ['cadmin-2', { id: 'cadmin-2', tenantId: 't2', userId: 'cadmin-2', role: Role.COLLEGE_ADMIN, status: AccountStatus.ACTIVE }],
      ])],
    ]);

    const fsService = {
      serverTimestamp: () => '2026-12-27T00:00:00.000Z',
      normalizeTimestamp: (v: unknown) => (typeof v === 'string' ? v : '2026-12-27T00:00:00.000Z'),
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

    const tenantsRepo = {
      findById: vi.fn((id: string) => Promise.resolve(docs.get('tenants')?.get(id) ?? null)),
      update: vi.fn((id: string, patch: { status?: TenantStatus }) => {
        const prev = docs.get('tenants')?.get(id);
        const next = { ...(prev ?? {}), ...patch };
        docs.get('tenants')?.set(id, next);
        return Promise.resolve(next);
      }),
    } as unknown as TenantsRepository;
    const quotaService = new TenantQuotaService(fsService);
    const auditLogService = { record: vi.fn().mockResolvedValue({ id: 'aud-t-1' }), recordEmergencyAccess: vi.fn() } as unknown as AuditLogService;
    const service = new TenantsService(tenantsRepo, quotaService, fsService, auditLogService, {} as unknown as EmailPort);
    const reflector = new Reflector();
    const firebaseAdminMock = { getApp: () => ({ name: '[DEFAULT]' }) } as unknown as import('../../firebase/firebase-admin.service').FirebaseAdminService;

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) => Promise.resolve({ uid: token.replace(/-jwt$/, '') })),
    } as unknown as import('firebase-admin').auth.Auth);

    @Module({
      controllers: [TenantsController],
      providers: [
        { provide: TenantsService, useValue: service },
        { provide: TenantsController, useFactory: () => new TenantsController(service) },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: fsService },
        { provide: AuditLogService, useValue: auditLogService },
        { provide: TenantQuotaService, useValue: quotaService },
        { provide: TenantsRepository, useValue: tenantsRepo },
        { provide: (await import('../../firebase/firebase-admin.service')).FirebaseAdminService, useValue: firebaseAdminMock },
        { provide: APP_GUARD, useFactory: () => new FirebaseAuthGuard(reflector, firebaseAdminMock, fsService) },
        { provide: APP_GUARD, useFactory: () => new TenantRbacGuard(reflector, fsService, auditLogService) },
      ],
    })
    class TestTenantsHttpModule {}

    const app = await NestFactory.create(TestTenantsHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const port = (app.getHttpServer() as { address: () => { port: number } }).address().port;
      const baseUrl = `http://127.0.0.1:${port}`;

      // Suspend as PLATFORM_ADMIN -> 200
      const suspRes = await fetch(`${baseUrl}/api/v1/tenants/t1/status`, {
        method: 'POST',
        headers: { Authorization: 'Bearer padmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: TenantStatus.SUSPENDED, reason: 'Billing hold review' }),
      });
      expect(suspRes.status).toBe(200);

      // College Admin is blocked on suspended tenant -> 403 TENANT_SUSPENDED
      const cadminBlocked = await fetch(`${baseUrl}/api/v1/tenants/t1/usage`, {
        headers: { Authorization: 'Bearer cadmin-1-jwt' },
      });
      expect(cadminBlocked.status).toBe(403);

      // Platform Admin can STILL inspect usage & restore suspended tenant -> 200
      const padminUsage = await fetch(`${baseUrl}/api/v1/tenants/t1/usage`, {
        headers: { Authorization: 'Bearer padmin-1-jwt' },
      });
      expect(padminUsage.status).toBe(200);

      const restoreRes = await fetch(`${baseUrl}/api/v1/tenants/t1/status`, {
        method: 'POST',
        headers: { Authorization: 'Bearer padmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: TenantStatus.ACTIVE, reason: 'Billing cleared and restored' }),
      });
      expect(restoreRes.status).toBe(200);
      const restoreJson = (await restoreRes.json()) as { status: TenantStatus };
      expect(restoreJson.status).toBe(TenantStatus.ACTIVE);

      // Active-tenant update by own College Admin -> 200
      const activeCadminPatch = await fetch(`${baseUrl}/api/v1/tenants/t1`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer cadmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'College One Updated' }),
      });
      expect(activeCadminPatch.status).toBe(200);
      expect(((await activeCadminPatch.json()) as { name: string }).name).toBe('College One Updated');

      // Cross-tenant update by College Admin of t2 -> 403
      const crossTenantPatch = await fetch(`${baseUrl}/api/v1/tenants/t1`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer cadmin-2-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Cross-tenant Tamper' }),
      });
      expect(crossTenantPatch.status).toBe(403);

      // Unauthorized Student role -> 403
      const studentPatch = await fetch(`${baseUrl}/api/v1/tenants/t1`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer student-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Student Tamper' }),
      });
      expect(studentPatch.status).toBe(403);

      // Re-suspend t1 -> Platform Admin CAN update metadata on suspended tenant (200), while College Admin is blocked (403)
      const reSuspendRes = await fetch(`${baseUrl}/api/v1/tenants/t1/status`, {
        method: 'POST',
        headers: { Authorization: 'Bearer padmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: TenantStatus.SUSPENDED, reason: 'Maintenance hold' }),
      });
      expect(reSuspendRes.status).toBe(200);

      const suspendedCadminPatch = await fetch(`${baseUrl}/api/v1/tenants/t1`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer cadmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Should Be Blocked' }),
      });
      expect(suspendedCadminPatch.status).toBe(403);

      const suspendedPadminPatch = await fetch(`${baseUrl}/api/v1/tenants/t1`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer padmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Suspended Metadata Updated', plan: 'college-pro' }),
      });
      expect(suspendedPadminPatch.status).toBe(200);
      expect(((await suspendedPadminPatch.json()) as { name: string }).name).toBe('Suspended Metadata Updated');

      // Archive t1 -> Platform Admin CAN also update metadata on archived tenant (200)
      const archiveRes = await fetch(`${baseUrl}/api/v1/tenants/t1/status`, {
        method: 'POST',
        headers: { Authorization: 'Bearer padmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: TenantStatus.ARCHIVED, reason: 'Annual archive' }),
      });
      expect(archiveRes.status).toBe(200);

      const archivedPadminPatch = await fetch(`${baseUrl}/api/v1/tenants/t1`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer padmin-1-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Archived Metadata Note' }),
      });
      expect(archivedPadminPatch.status).toBe(200);
      expect(((await archivedPadminPatch.json()) as { name: string }).name).toBe('Archived Metadata Note');
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);
});
