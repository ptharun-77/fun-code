import { AccountStatus, Role, TenantStatus } from '@fun-code/contracts';
import {
  type ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { AppRequest } from '../../common/types/request-context';
import type { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import type { AuditLogService } from '../platform-ops/audit-log.service';
import {
  ALLOW_GLOBAL_ROLES_KEY,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  REQUIRE_TENANT_KEY,
  ROLES_KEY,
} from './decorators/auth.decorators';
import { FirebaseAuthGuard } from './guards/firebase-auth.guard';
import { TenantRbacGuard } from './guards/tenant-rbac.guard';
import { Permission } from './rbac/permissions';

function makeHttpContext(req: Partial<AppRequest> & { headers?: Record<string, string> }): {
  context: ExecutionContext;
  request: AppRequest;
} {
  const headersLower: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    headersLower[k.toLowerCase()] = v;
  }

  const request = {
    params: req.params ?? {},
    ip: req.ip ?? '127.0.0.1',
    requestId: 'req-auth-1',
    auth: req.auth,
    header: (name: string) => headersLower[name.toLowerCase()],
  } as unknown as AppRequest;

  class TestCtrl {
    action(): void {}
  }

  const context = {
    getType: () => 'http',
    getHandler: () => () => undefined,
    getClass: () => TestCtrl,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { context, request };
}

describe('FirebaseAuthGuard & TenantRbacGuard', () => {
  it('verifies Firebase ID token with revocation check and rejects suspended users', async () => {
    const verifyIdToken = vi.fn().mockResolvedValue({
      uid: 'uid-1',
      email: 'alice@college.edu',
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken,
    } as unknown as admin.auth.Auth);

    const userStore = new Map<string, Record<string, unknown>>([
      [
        'uid-1',
        {
          email: 'alice@college.edu',
          displayName: 'Alice',
          status: AccountStatus.ACTIVE,
          globalRole: Role.STUDENT,
        },
      ],
      [
        'uid-suspended',
        {
          email: 'bob@college.edu',
          displayName: 'Bob',
          status: AccountStatus.SUSPENDED,
        },
      ],
    ]);

    const firestore = {
      collection: () => ({
        doc: (id: string) => ({
          get: () =>
            Promise.resolve({
              exists: userStore.has(id),
              id,
              data: () => userStore.get(id),
            }),
        }),
      }),
    } as unknown as FirestoreService;

    const firebaseAdmin = {
      getApp: () => ({ name: '[DEFAULT]' }) as admin.app.App,
    } as unknown as FirebaseAdminService;

    const reflector = {
      getAllAndOverride: vi.fn(() => false),
    } as unknown as Reflector;

    const guard = new FirebaseAuthGuard(reflector, firebaseAdmin, firestore);

    // Missing token
    const noTokenCtx = makeHttpContext({});
    await expect(guard.canActivate(noTokenCtx.context)).rejects.toThrow(
      UnauthorizedException,
    );

    // Valid token -> verifies with checkRevoked=true and attaches auth context
    const validCtx = makeHttpContext({
      headers: { Authorization: 'Bearer valid-jwt-token' },
    });
    await expect(guard.canActivate(validCtx.context)).resolves.toBe(true);
    expect(verifyIdToken).toHaveBeenCalledWith('valid-jwt-token', true);
    expect(validCtx.request.auth?.uid).toBe('uid-1');

    // Suspended user blocked
    verifyIdToken.mockResolvedValueOnce({ uid: 'uid-suspended' });
    const suspendedCtx = makeHttpContext({
      headers: { Authorization: 'Bearer suspended-jwt' },
    });
    await expect(guard.canActivate(suspendedCtx.context)).rejects.toThrow(
      ForbiddenException,
    );

    vi.restoreAllMocks();
  }, 15_000);

  it('enforces server-side membership, suspended-tenant lock, and Super Admin emergency audit', async () => {
    const tenants = new Map<string, Record<string, unknown>>([
      ['t-active', { status: TenantStatus.ACTIVE }],
      ['t-suspended', { status: TenantStatus.SUSPENDED }],
    ]);

    const memberships = new Map<string, Record<string, unknown>>([
      ['t-active/u-student', { role: Role.STUDENT, status: AccountStatus.ACTIVE }],
      ['t-active/u-admin', { role: Role.COLLEGE_ADMIN, status: AccountStatus.ACTIVE }],
      ['t-active/u-invited', { role: Role.COLLEGE_ADMIN, status: AccountStatus.INVITED }],
      ['t-suspended/u-admin', { role: Role.COLLEGE_ADMIN, status: AccountStatus.ACTIVE }],
    ]);

    const firestore = {
      collection: (name: string) => ({
        doc: (tenantId: string) => ({
          get: () =>
            Promise.resolve({
              exists: name === 'tenants' && tenants.has(tenantId),
              data: () => tenants.get(tenantId),
            }),
          collection: () => ({
            doc: (uid: string) => ({
              get: () => {
                const key = `${tenantId}/${uid}`;
                return Promise.resolve({
                  exists: memberships.has(key),
                  data: () => memberships.get(key),
                });
              },
            }),
          }),
        }),
      }),
    } as unknown as FirestoreService;

    const recordEmergencyAccessMock = vi
      .fn()
      .mockResolvedValue({ id: 'audit-1' });
    const auditLogService = {
      recordEmergencyAccess: recordEmergencyAccessMock,
    } as unknown as AuditLogService;

    const reflector = {
      getAllAndOverride: vi.fn((key: string) => {
        if (key === IS_PUBLIC_KEY) return false;
        if (key === ROLES_KEY) return [Role.COLLEGE_ADMIN, Role.SUPER_ADMIN];
        if (key === PERMISSIONS_KEY) return [Permission.TENANTS_INVITE];
        if (key === REQUIRE_TENANT_KEY) return true;
        if (key === ALLOW_GLOBAL_ROLES_KEY) return [];
        return undefined;
      }),
    } as unknown as Reflector;

    const guard = new TenantRbacGuard(reflector, firestore, auditLogService);

    // Student cannot invoke College Admin route even if trying to spoof headers
    const studentCtx = makeHttpContext({
      params: { tenantId: 't-active' },
      headers: { 'x-role': 'SUPER_ADMIN' },
      auth: {
        uid: 'u-student',
        email: 's@test.edu',
        displayName: 'Student',
        accountStatus: AccountStatus.ACTIVE,
      },
    });
    await expect(guard.canActivate(studentCtx.context)).rejects.toThrow(
      ForbiddenException,
    );

    // Inactive membership rejected
    const invitedCtx = makeHttpContext({
      params: { tenantId: 't-active' },
      auth: {
        uid: 'u-invited',
        email: 'i@test.edu',
        displayName: 'Invited',
        accountStatus: AccountStatus.ACTIVE,
      },
    });
    await expect(guard.canActivate(invitedCtx.context)).rejects.toThrow(
      ForbiddenException,
    );

    // Active College Admin succeeds on active tenant
    const adminCtx = makeHttpContext({
      params: { tenantId: 't-active' },
      auth: {
        uid: 'u-admin',
        email: 'a@test.edu',
        displayName: 'Admin',
        accountStatus: AccountStatus.ACTIVE,
      },
    });
    await expect(guard.canActivate(adminCtx.context)).resolves.toBe(true);
    expect(adminCtx.request.tenantContext?.role).toBe(Role.COLLEGE_ADMIN);

    // College Admin blocked on suspended tenant
    const suspendedTenantCtx = makeHttpContext({
      params: { tenantId: 't-suspended' },
      auth: {
        uid: 'u-admin',
        email: 'a@test.edu',
        displayName: 'Admin',
        accountStatus: AccountStatus.ACTIVE,
      },
    });
    await expect(
      guard.canActivate(suspendedTenantCtx.context),
    ).rejects.toThrow(ForbiddenException);

    // Super Admin emergency access on suspended tenant requires reason and records audit
    const superCtx = makeHttpContext({
      params: { tenantId: 't-suspended' },
      headers: {
        'x-emergency-access-reason': 'Investigating billing lockout incident #42',
        'x-emergency-access-ttl-minutes': '30',
      },
      auth: {
        uid: 'u-super',
        email: 'super@funcode.dev',
        displayName: 'Super Admin',
        accountStatus: AccountStatus.ACTIVE,
        globalRole: Role.SUPER_ADMIN,
      },
    });
    await expect(guard.canActivate(superCtx.context)).resolves.toBe(true);
    expect(superCtx.request.tenantContext?.isEmergencyAccess).toBe(true);
    expect(recordEmergencyAccessMock).toHaveBeenCalledTimes(1);
  });
});
