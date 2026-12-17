import { AccountStatus, Role } from '@fun-code/contracts';
import {
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreNotConfiguredError } from '../../common/firestore/firestore.errors';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { AppRequest, VerifiedAuthContext } from '../../common/types/request-context';
import type { AuditLogService } from '../platform-ops/audit-log.service';
import { RuntimeRegistryController } from './runtime-registry.controller';
import { RuntimeRegistryService } from './runtime-registry.service';

function createInMemoryFirestore(): FirestoreService {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    serverTimestamp: () => new Date('2026-12-17T00:00:00.000Z'),
    collection: (name: string) => ({
      get: () =>
        Promise.resolve({
          docs: Array.from(docs.entries())
            .filter(([k]) => k.startsWith(`${name}/`))
            .map(([, v]) => ({ data: () => v })),
        }),
      doc: (id: string) => ({
        get: () => {
          const val = docs.get(`${name}/${id}`);
          return Promise.resolve({
            exists: val !== undefined,
            data: () => val,
          });
        },
        set: (payload: Record<string, unknown>) => {
          docs.set(`${name}/${id}`, payload);
          return Promise.resolve();
        },
      }),
    }),
  } as unknown as FirestoreService;
}

const ADMIN_ACTOR: VerifiedAuthContext = {
  uid: 'admin-1',
  email: 'admin@funcode.dev',
  displayName: 'Platform Admin',
  accountStatus: AccountStatus.ACTIVE,
  globalRole: Role.PLATFORM_ADMIN,
};

describe('RuntimeRegistryService & RuntimeRegistryController', () => {
  it('lists seeded server-controlled runtimes and redacts privileged fields for non-operators', async () => {
    const firestore = {
      collection: () => {
        throw new FirestoreNotConfiguredError();
      },
    } as unknown as FirestoreService;
    const auditMock = { record: vi.fn() } as unknown as AuditLogService;
    const service = new RuntimeRegistryService(firestore, auditMock);
    const controller = new RuntimeRegistryController(service);

    const studentReq = {
      auth: {
        uid: 'stu-1',
        email: 's@college.edu',
        displayName: 'Student',
        accountStatus: AccountStatus.ACTIVE,
      },
      tenantContext: {
        tenantId: 't1',
        role: Role.STUDENT,
        isEmergencyAccess: false,
      },
    } as unknown as AppRequest;

    const studentList = await controller.listRuntimes(studentReq);
    expect(studentList.length).toBeGreaterThanOrEqual(5);
    const pyPublic = studentList.find((r) => r.languageId === 'python-3.12');
    expect(pyPublic).toBeDefined();
    expect(pyPublic && 'dockerImage' in pyPublic).toBe(false);
    expect(pyPublic && 'runCmd' in pyPublic).toBe(false);

    const adminReq = {
      auth: ADMIN_ACTOR,
    } as unknown as AppRequest;
    const adminList = await controller.listRuntimes(adminReq, 'true');
    const pyAdmin = adminList.find((r) => r.languageId === 'python-3.12');
    expect(pyAdmin && 'dockerImage' in pyAdmin ? pyAdmin.dockerImage : undefined).toBe(
      'python:3.12-alpine',
    );
  });

  it('registers new runtimes, rejects invalid/unknown fields, and manages enabled status with audit logs', async () => {
    const firestore = createInMemoryFirestore();
    const recordAuditMock = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const auditService = {
      record: recordAuditMock,
    } as unknown as AuditLogService;
    const service = new RuntimeRegistryService(firestore, auditService);

    const registered = await service.registerRuntime(ADMIN_ACTOR, {
      languageId: 'rust-1.82',
      displayName: 'Rust 1.82',
      version: '1.82.0',
      dockerImage: 'rust:1.82-alpine',
      compileCmd: 'rustc -O main.rs -o main',
      runCmd: './main',
      cpuLimit: 1,
      memoryMb: 256,
      timeoutMs: 3000,
      enabled: true,
      starterTemplate: 'fn main() {}\n',
    });

    expect(registered.languageId).toBe('rust-1.82');
    expect(recordAuditMock).toHaveBeenCalledTimes(1);

    await expect(
      service.registerRuntime(ADMIN_ACTOR, {
        ...registered,
        unexpectedPrivilegeFlag: true,
      } as unknown as Parameters<RuntimeRegistryService['registerRuntime']>[1]),
    ).rejects.toThrow();

    const disabled = await service.updateRuntimeStatus(
      'rust-1.82',
      ADMIN_ACTOR,
      { enabled: false, reason: 'Maintenance patch' },
    );
    expect(disabled.enabled).toBe(false);
    expect(recordAuditMock).toHaveBeenCalledTimes(2);

    await expect(
      service.getEnabledRuntimeOrThrow('rust-1.82'),
    ).rejects.toThrow(BadRequestException);

    await expect(service.getRuntime('unknown-lang')).rejects.toThrow(
      NotFoundException,
    );
  });
});
