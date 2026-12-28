import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  AcademicEntityStatus,
  AccountStatus,
  MentorAssignmentScope,
  Role,
  type StudentCsvPreviewReport,
  TenantStatus,
} from '@fun-code/contracts';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Module,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, NestFactory, Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { IdempotencyInterceptor } from '../../common/interceptors/idempotency.interceptor';
import { type StoragePort } from '../../common/ports/storage.port';
import type { RedisService } from '../../common/redis/redis.service';
import type { AppRequest } from '../../common/types/request-context';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import { QueueService } from '../../queue/queue.service';
import { FirebaseAuthGuard } from '../identity-auth/guards/firebase-auth.guard';
import { TenantRbacGuard } from '../identity-auth/guards/tenant-rbac.guard';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { TenantQuotaService } from '../tenants/tenant-quota.service';
import { AcademicsController } from './academics.controller';
import { AcademicsRepository } from './academics.repository';
import { AcademicsService } from './academics.service';

class InMemoryTenantHierarchyFirestore {
  private readonly cols = new Map<string, Map<string, Record<string, unknown>>>();
  private seq = 0;
  private txQueue: Promise<void> = Promise.resolve();

  private getMap(path: string): Map<string, Record<string, unknown>> {
    let map = this.cols.get(path);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      this.cols.set(path, map);
    }
    return map;
  }

  public seedDoc(path: string, id: string, data: Record<string, unknown>): void {
    this.getMap(path).set(id, structuredClone(data));
  }

  public getDoc(path: string, id: string): Record<string, unknown> | undefined {
    const val = this.getMap(path).get(id);
    return val ? structuredClone(val) : undefined;
  }

  public createFirestoreService(): FirestoreService {
    const resolveVal = (v: unknown): unknown => {
      if (v === '__SERVER_TS__') {
        this.seq += 1;
        return new Date(1_766_200_000_000 + this.seq * 1000);
      }
      return v;
    };

    const resolveObj = (input: Record<string, unknown>): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) {
        out[k] = resolveVal(v);
      }
      return out;
    };

    const makeSnap = (
      id: string,
      data: Record<string, unknown> | undefined,
      ref: admin.firestore.DocumentReference,
    ): admin.firestore.DocumentSnapshot =>
      ({
        id,
        ref,
        exists: data !== undefined,
        data: () => (data ? structuredClone(data) : undefined),
      }) as unknown as admin.firestore.DocumentSnapshot;

    const makeCol = (colPath: string): admin.firestore.CollectionReference => {
      const map = this.getMap(colPath);

      const makeDocRef = (id: string): admin.firestore.DocumentReference => {
        const ref = {
          id,
          path: `${colPath}/${id}`,
          collection: (sub: string) => makeCol(`${colPath}/${id}/${sub}`),
          get: () => Promise.resolve(makeSnap(id, map.get(id), ref)),
          set: (
            payload: Record<string, unknown>,
            opts?: { merge?: boolean },
          ) => {
            const prev = opts?.merge ? (map.get(id) ?? {}) : {};
            map.set(id, { ...prev, ...resolveObj(payload) });
            return Promise.resolve();
          },
          update: (payload: Record<string, unknown>) => {
            const prev = map.get(id);
            if (!prev) {
              return Promise.reject(new Error(`Doc ${colPath}/${id} not found`));
            }
            map.set(id, { ...prev, ...resolveObj(payload) });
            return Promise.resolve();
          },
          delete: () => {
            map.delete(id);
            return Promise.resolve();
          },
        } as unknown as admin.firestore.DocumentReference;
        return ref;
      };

      interface QState {
        wheres: Array<{ field: string; value: unknown }>;
        orderField?: string;
        orderDir?: 'asc' | 'desc';
        limitVal?: number;
      }

      const buildQuery = (state: QState): admin.firestore.Query =>
        ({
          where: (field: string, _op: string, value: unknown) =>
            buildQuery({
              ...state,
              wheres: [...state.wheres, { field, value }],
            }),
          orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') =>
            buildQuery({ ...state, orderField: field, orderDir: dir }),
          limit: (n: number) => buildQuery({ ...state, limitVal: n }),
          get: () => {
            let entries = Array.from(map.entries()).map(([id, data]) => ({
              id,
              data,
            }));
            for (const w of state.wheres) {
              entries = entries.filter((e) => e.data[w.field] === w.value);
            }
            if (state.orderField) {
              const field = state.orderField;
              const dir = state.orderDir === 'desc' ? -1 : 1;
              entries.sort((a, b) => {
                const av = a.data[field];
                const bv = b.data[field];
                const aStr = typeof av === 'string' ? av : '';
                const bStr = typeof bv === 'string' ? bv : '';
                return aStr.localeCompare(bStr) * dir;
              });
            }
            if (state.limitVal !== undefined) {
              entries = entries.slice(0, state.limitVal);
            }
            return Promise.resolve({
              docs: entries.map((e) =>
                makeSnap(e.id, e.data, makeDocRef(e.id)),
              ),
            });
          },
        }) as unknown as admin.firestore.Query;

      return {
        doc: (id?: string) => makeDocRef(id ?? `auto-${++this.seq}`),
        where: (field: string, _op: string, value: unknown) =>
          buildQuery({ wheres: [{ field, value }] }),
        orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') =>
          buildQuery({ wheres: [], orderField: field, orderDir: dir }),
        limit: (n: number) => buildQuery({ wheres: [], limitVal: n }),
        get: () => buildQuery({ wheres: [] }).get(),
      } as unknown as admin.firestore.CollectionReference;
    };

    return {
      serverTimestamp: () => '__SERVER_TS__',
      collection: (name: string) => makeCol(name),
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
            get: (ref: admin.firestore.DocumentReference) => ref.get(),
            set: (
              ref: admin.firestore.DocumentReference,
              data: Record<string, unknown>,
              opts?: admin.firestore.SetOptions,
            ) => {
              void (opts ? ref.set(data, opts) : ref.set(data));
              return tx;
            },
            update: (
              ref: admin.firestore.DocumentReference,
              data: Record<string, unknown>,
            ) => {
              void ref.update(data);
              return tx;
            },
            delete: (ref: admin.firestore.DocumentReference) => {
              void ref.delete();
              return tx;
            },
          } as unknown as admin.firestore.Transaction;
          return await fn(tx);
        } finally {
          release();
        }
      },
      normalizeTimestamp: (v: unknown) =>
        v instanceof Date
          ? v.toISOString()
          : typeof v === 'string'
            ? v
            : new Date(1_766_200_000_000).toISOString(),
    } as unknown as FirestoreService;
  }
}

function makeServiceBundle(store: InMemoryTenantHierarchyFirestore) {
  const firestore = store.createFirestoreService();
  const auditRecord = vi.fn().mockResolvedValue({ id: 'audit-1' });
  const queueAdd = vi.fn().mockResolvedValue({ id: 'job-roster-1' });

  const repo = new AcademicsRepository(firestore);
  const quotaService = new TenantQuotaService(firestore);
  const auditService = {
    record: auditRecord,
    recordEmergencyAccess: vi.fn(),
  } as unknown as AuditLogService;
  const queueService = {
    rosterImportsQueue: { add: queueAdd },
  } as unknown as QueueService;
  const storagePort = {
    getSignedReadUrl: vi.fn().mockResolvedValue('https://signed.local/file'),
  } as unknown as StoragePort;

  const service = new AcademicsService(
    repo,
    quotaService,
    auditService,
    queueService,
    storagePort,
  );
  const controller = new AcademicsController(service);

  return {
    firestore,
    repo,
    service,
    controller,
    auditRecord,
    queueAdd,
    auditService,
    storagePort,
  };
}

function makeAdminReq(tenantId: string): AppRequest {
  return {
    auth: {
      uid: 'admin-1',
      email: 'cadmin@mit.edu',
      displayName: 'College Admin',
      accountStatus: AccountStatus.ACTIVE,
    },
    tenantContext: {
      tenantId,
      role: Role.COLLEGE_ADMIN,
      isEmergencyAccess: false,
    },
    ip: '127.0.0.1',
    requestId: 'req-acad-1',
    header: () => undefined,
  } as unknown as AppRequest;
}

describe('AcademicsModule (Hierarchy, Transfers, Mentors & CSV Import)', () => {
  it('manages tenant-scoped academic hierarchy CRUD, validates parent ownership/active status, and enforces student transfers with immutable history', async () => {
    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });
    store.seedDoc('tenants', 'stanford', {
      id: 'stanford',
      name: 'Stanford',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });
    store.seedDoc('tenants', 'suspended-college', {
      id: 'suspended-college',
      name: 'Suspended College',
      status: TenantStatus.SUSPENDED,
      plan: 'spark-free',
    });

    const { controller, service, auditRecord } = makeServiceBundle(store);
    const req = makeAdminReq('mit');

    // Suspended tenant writes rejected
    await expect(
      controller.createCampus(makeAdminReq('suspended-college'), 'suspended-college', {
        name: 'Blocked Campus',
        code: 'BLK',
        status: AcademicEntityStatus.ACTIVE,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Create Campus -> Department -> Program -> AcademicYear -> Batch -> Section
    const campus = await controller.createCampus(req, 'mit', {
      name: 'Main Campus',
      code: 'MAIN',
      status: AcademicEntityStatus.ACTIVE,
    });
    const dept = await controller.createDepartment(req, 'mit', {
      campusId: campus.id,
      name: 'Computer Science',
      code: 'CSE',
      status: AcademicEntityStatus.ACTIVE,
    });
    const program = await controller.createProgram(req, 'mit', {
      departmentId: dept.id,
      name: 'B.Tech CSE',
      code: 'BTECH-CSE',
      durationYears: 4,
      status: AcademicEntityStatus.ACTIVE,
    });
    const year = await controller.createAcademicYear(req, 'mit', {
      label: '2026-2027',
      startsAt: '2026-07-01T00:00:00.000Z',
      endsAt: '2027-06-30T00:00:00.000Z',
      isCurrent: true,
      status: AcademicEntityStatus.ACTIVE,
    });
    const batch1 = await controller.createBatch(req, 'mit', {
      programId: program.id,
      academicYearId: year.id,
      name: 'CSE 2026',
      graduationYear: 2026,
      status: AcademicEntityStatus.ACTIVE,
    });
    const batch2 = await controller.createBatch(req, 'mit', {
      programId: program.id,
      academicYearId: year.id,
      name: 'CSE 2027',
      graduationYear: 2027,
      status: AcademicEntityStatus.ACTIVE,
    });
    const secA = await controller.createSection(req, 'mit', {
      batchId: batch1.id,
      name: 'Section A',
      capacity: 60,
      status: AcademicEntityStatus.ACTIVE,
    });
    const secB = await controller.createSection(req, 'mit', {
      batchId: batch2.id,
      name: 'Section B',
      capacity: 60,
      status: AcademicEntityStatus.ACTIVE,
    });

    // Cross-tenant parent validation rejected
    await expect(
      controller.createDepartment(makeAdminReq('stanford'), 'stanford', {
        campusId: campus.id,
        name: 'Hijacked Dept',
        code: 'HIJ',
        status: AcademicEntityStatus.ACTIVE,
      }),
    ).rejects.toThrow();

    // Seed student in batch1 / secA
    store.seedDoc('tenants/mit/students', 'stu-1', {
      id: 'stu-1',
      tenantId: 'mit',
      userId: 'stu-1',
      registerNo: '22CS001',
      email: 'alice@mit.edu',
      displayName: 'Alice',
      batchId: batch1.id,
      sectionId: secA.id,
      status: AccountStatus.ACTIVE,
    });

    // Section belonging to wrong batch rejected
    await expect(
      controller.transferStudent(req, 'mit', 'stu-1', {
        toBatchId: batch1.id,
        toSectionId: secB.id,
        reason: 'Invalid batch/section combination',
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid transfer updates batch/section and appends immutable history
    const transferRes = await controller.transferStudent(req, 'mit', 'stu-1', {
      toBatchId: batch2.id,
      toSectionId: secB.id,
      reason: 'Semester upgrade',
    });
    expect(transferRes.student.batchId).toBe(batch2.id);
    expect(transferRes.student.sectionId).toBe(secB.id);
    expect(transferRes.history.fromBatchId).toBe(batch1.id);
    expect(transferRes.history.fromSectionId).toBe(secA.id);
    expect(transferRes.history.toBatchId).toBe(batch2.id);
    expect(transferRes.history.toSectionId).toBe(secB.id);

    const transfers = await service.listStudentTransfers('mit', 'stu-1');
    expect(transfers).toHaveLength(1);
    expect(transfers[0]?.reason).toBe('Semester upgrade');
    expect(auditRecord).toHaveBeenCalled();
  });

  it('enforces mentor assignments and immediately revokes visibility when an assignment ends or student transfers', async () => {
    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });
    store.seedDoc('tenants/mit/memberships', 'mentor-1', {
      id: 'mentor-1',
      tenantId: 'mit',
      userId: 'mentor-1',
      role: Role.MENTOR,
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/programs', 'prog-1', {
      id: 'prog-1',
      tenantId: 'mit',
      departmentId: 'dept-1',
      name: 'CSE',
      code: 'CSE',
      durationYears: 4,
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/batches', 'batch-1', {
      id: 'batch-1',
      tenantId: 'mit',
      programId: 'prog-1',
      name: 'Batch 1',
      graduationYear: 2026,
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/batches', 'batch-2', {
      id: 'batch-2',
      tenantId: 'mit',
      programId: 'prog-1',
      name: 'Batch 2',
      graduationYear: 2027,
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/sections', 'sec-1', {
      id: 'sec-1',
      tenantId: 'mit',
      batchId: 'batch-1',
      name: 'A',
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/students', 'stu-1', {
      id: 'stu-1',
      tenantId: 'mit',
      userId: 'stu-1',
      registerNo: 'CS100',
      email: 's1@mit.edu',
      displayName: 'Student 1',
      batchId: 'batch-1',
      sectionId: 'sec-1',
      status: AccountStatus.ACTIVE,
    });

    const { controller, service } = makeServiceBundle(store);
    const req = makeAdminReq('mit');

    // Initially mentor has no access
    await expect(
      service.assertMentorCanAccessStudent('mit', 'mentor-1', 'stu-1'),
    ).rejects.toThrow(ForbiddenException);

    // Assign mentor to section
    const secAssignment = await controller.assignMentor(req, 'mit', {
      mentorUid: 'mentor-1',
      scopeType: MentorAssignmentScope.SECTION,
      targetId: 'sec-1',
    });

    // Mentor now has visibility
    const accessed = await service.assertMentorCanAccessStudent(
      'mit',
      'mentor-1',
      'stu-1',
    );
    expect(accessed.id).toBe('stu-1');

    // Ending assignment immediately revokes mentor visibility (SRS §4.3)
    const ended = await controller.endMentorAssignment(
      req,
      'mit',
      secAssignment.id,
    );
    expect(ended.active).toBe(false);

    await expect(
      service.assertMentorCanAccessStudent('mit', 'mentor-1', 'stu-1'),
    ).rejects.toThrow(ForbiddenException);

    // Assign mentor to batch-1, then transfer student to batch-2 -> visibility immediately revoked
    await controller.assignMentor(req, 'mit', {
      mentorUid: 'mentor-1',
      scopeType: MentorAssignmentScope.BATCH,
      targetId: 'batch-1',
    });
    await expect(
      service.assertMentorCanAccessStudent('mit', 'mentor-1', 'stu-1'),
    ).resolves.toBeDefined();

    await controller.transferStudent(req, 'mit', 'stu-1', {
      toBatchId: 'batch-2',
      reason: 'Moved batch',
    });
    await expect(
      service.assertMentorCanAccessStudent('mit', 'mentor-1', 'stu-1'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('previews CSV roster uploads without writing, detects duplicates/malformed rows, enforces 5MB/MIME allowlist, and commits idempotent BullMQ job', async () => {
    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT',
      status: TenantStatus.ACTIVE,
      plan: 'spark-free',
    });
    store.seedDoc('tenants/mit/students', 'reg-existing', {
      id: 'reg-existing',
      tenantId: 'mit',
      userId: 'u-existing',
      registerNo: '22CS999',
      email: 'existing@mit.edu',
      displayName: 'Existing',
      status: AccountStatus.ACTIVE,
    });

    const { controller, service, queueAdd } = makeServiceBundle(store);

    // Reject disallowed file extension / MIME type
    await expect(
      service.previewStudentCsvImport('mit', {
        csvContent: 'registerNo,email,displayName\n22CS001,a@mit.edu,Alice',
        fileName: 'payload.exe',
        mimeType: 'application/x-msdownload',
        byteSize: 64,
      }),
    ).rejects.toThrow(BadRequestException);

    // Reject > 5 MB file
    await expect(
      service.previewStudentCsvImport('mit', {
        csvContent: 'registerNo,email,displayName\n22CS001,a@mit.edu,Alice',
        fileName: 'roster.csv',
        mimeType: 'text/csv',
        byteSize: 5 * 1024 * 1024 + 1,
      }),
    ).rejects.toThrow(BadRequestException);

    const csv = [
      'registerNo,email,displayName,role,batch,section',
      '22CS001,alice@mit.edu,Alice,STUDENT,batch-1,sec-1',
      '22CS002,alice@mit.edu,Alice Dup Email,STUDENT,batch-1,sec-1',
      '22CS001,bob@mit.edu,Bob Dup Reg,STUDENT,batch-1,sec-1',
      '22CS999,newmail@mit.edu,Existing Reg,STUDENT,batch-1,sec-1',
      '22CS003,not-an-email,Bad Email,STUDENT,batch-1,sec-1',
      '22CS004,hack@mit.edu,Admin Escalation,SUPER_ADMIN,batch-1,sec-1',
    ].join('\n');

    const preview = await controller.previewStudentImport(
      'mit',
      {
        originalname: 'students.csv',
        mimetype: 'text/csv',
        size: Buffer.byteLength(csv, 'utf8'),
        buffer: Buffer.from(csv, 'utf8'),
      },
      { sendInvitationEmails: true },
    );

    expect(preview.totalRows).toBe(6);
    expect(preview.validCount).toBe(1);
    expect(preview.duplicateEmailCount).toBe(1);
    expect(preview.duplicateRegisterNoCount).toBe(2);
    expect(preview.malformedCount).toBe(2);
    expect(preview.quota.activeUsersLimit).toBe(250);
    expect(preview.quota.exceedsQuota).toBe(false);
    // Dry-run preview must NOT write any new students or enqueue jobs
    expect(queueAdd).not.toHaveBeenCalled();
    expect(store.getDoc('tenants/mit/rosterImports', 'any')).toBeUndefined();

    // Commit requires Idempotency-Key
    const reqWithoutKey = makeAdminReq('mit');
    await expect(
      controller.commitStudentImport(
        reqWithoutKey,
        'mit',
        undefined,
        { csvContent: csv, sendInvitationEmails: true },
      ),
    ).rejects.toThrow(BadRequestException);

    const reqWithKey = {
      ...makeAdminReq('mit'),
      header: (h: string) =>
        h.toLowerCase() === 'idempotency-key' ? 'commit-key-1' : undefined,
    } as unknown as AppRequest;

    const committed = await controller.commitStudentImport(
      reqWithKey,
      'mit',
      undefined,
      { csvContent: csv, sendInvitationEmails: true, batchSize: 25 },
    );
    expect(committed.status).toBe('QUEUED');
    expect(committed.totalRows).toBe(6);
    expect(queueAdd).toHaveBeenCalledTimes(1);
  });

  it('enforces Idempotency-Key and tenant RBAC over HTTP for academics endpoints', async () => {
    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });
    store.seedDoc('users', 'cadmin-1', {
      email: 'cadmin@mit.edu',
      displayName: 'Admin',
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/memberships', 'cadmin-1', {
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('users', 'student-1', {
      email: 'stu@mit.edu',
      displayName: 'Student',
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/memberships', 'student-1', {
      role: Role.STUDENT,
      status: AccountStatus.ACTIVE,
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) =>
        Promise.resolve({
          uid: token === 'admin-jwt' ? 'cadmin-1' : 'student-1',
        }),
      ),
    } as unknown as admin.auth.Auth);

    const bundle = makeServiceBundle(store);
    const reflector = new Reflector();
    const firebaseAdminMock = {
      getApp: () => ({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;
    const redisUnavailable = {
      get: vi.fn().mockResolvedValue({ available: false }),
      setNx: vi.fn(),
      setEx: vi.fn(),
      del: vi.fn(),
    } as unknown as RedisService;

    @Module({
      controllers: [AcademicsController],
      providers: [
        { provide: AcademicsRepository, useValue: bundle.repo },
        { provide: AcademicsService, useValue: bundle.service },
        {
          provide: AcademicsController,
          useFactory: () => new AcademicsController(bundle.service),
        },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: bundle.firestore },
        { provide: AuditLogService, useValue: bundle.auditService },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new FirebaseAuthGuard(reflector, firebaseAdminMock, bundle.firestore),
        },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new TenantRbacGuard(reflector, bundle.firestore, bundle.auditService),
        },
        {
          provide: APP_INTERCEPTOR,
          useFactory: () => new IdempotencyInterceptor(reflector, redisUnavailable),
        },
      ],
    })
    class TestAcademicsHttpModule {}

    const app = await NestFactory.create(TestAcademicsHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const httpServer = app.getHttpServer() as {
        address: () => { port: number };
      };
      const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

      // Student cannot create a campus (403)
      const stuRes = await fetch(`${baseUrl}/api/v1/tenants/mit/academics/campuses`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer student-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Main', code: 'MAIN' }),
      });
      expect(stuRes.status).toBe(403);

      // Commit without Idempotency-Key returns 400
      const noIdemRes = await fetch(
        `${baseUrl}/api/v1/tenants/mit/imports/students/commit`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            csvContent: 'registerNo,email,displayName\nCS01,a@mit.edu,Alice',
          }),
        },
      );
      expect(noIdemRes.status).toBe(400);

      // Commit with Idempotency-Key returns 202
      const okCommitRes = await fetch(
        `${baseUrl}/api/v1/tenants/mit/imports/students/commit`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-jwt',
            'Content-Type': 'application/json',
            'Idempotency-Key': 'http-commit-1',
          },
          body: JSON.stringify({
            csvContent: 'registerNo,email,displayName\nCS01,a@mit.edu,Alice',
          }),
        },
      );
      expect(okCommitRes.status).toBe(202);
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);

  it('verifies sample-students.csv multipart preview, commit, and idempotent replay over HTTP', async () => {
    const csvPath = path.resolve(
      __dirname,
      '../../../../..',
      'sample-students.csv',
    );
    const csvBuffer = readFileSync(csvPath);

    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });
    store.seedDoc('users', 'cadmin-1', {
      email: 'cadmin@mit.edu',
      displayName: 'College Admin',
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/memberships', 'cadmin-1', {
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn().mockResolvedValue({ uid: 'cadmin-1' }),
    } as unknown as admin.auth.Auth);

    const bundle = makeServiceBundle(store);
    const reflector = new Reflector();
    const firebaseAdminMock = {
      getApp: () => ({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;

    // Working in-memory Redis mock to exercise IdempotencyInterceptor replay
    const redisStore = new Map<string, string>();
    const redisInMemory = {
      get: vi.fn((key: string) =>
        Promise.resolve({
          available: true,
          value: redisStore.get(key) ?? null,
        }),
      ),
      setNx: vi.fn((key: string, val: string) => {
        if (redisStore.has(key)) {
          return Promise.resolve({ available: true, acquired: false });
        }
        redisStore.set(key, val);
        return Promise.resolve({ available: true, acquired: true });
      }),
      setEx: vi.fn((key: string, val: string) => {
        redisStore.set(key, val);
        return Promise.resolve({ available: true });
      }),
      del: vi.fn((key: string) => {
        redisStore.delete(key);
        return Promise.resolve({ available: true });
      }),
    } as unknown as RedisService;

    @Module({
      controllers: [AcademicsController],
      providers: [
        { provide: AcademicsRepository, useValue: bundle.repo },
        { provide: AcademicsService, useValue: bundle.service },
        {
          provide: AcademicsController,
          useFactory: () => new AcademicsController(bundle.service),
        },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: bundle.firestore },
        { provide: AuditLogService, useValue: bundle.auditService },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new FirebaseAuthGuard(reflector, firebaseAdminMock, bundle.firestore),
        },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new TenantRbacGuard(reflector, bundle.firestore, bundle.auditService),
        },
        {
          provide: APP_INTERCEPTOR,
          useFactory: () => new IdempotencyInterceptor(reflector, redisInMemory),
        },
      ],
    })
    class TestSampleCsvHttpModule {}

    const app = await NestFactory.create(TestSampleCsvHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const httpServer = app.getHttpServer() as {
        address: () => { port: number };
      };
      const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

      const buildForm = (): FormData => {
        const form = new FormData();
        form.append(
          'file',
          new Blob([csvBuffer], { type: 'text/csv' }),
          'sample-students.csv',
        );
        return form;
      };

      // 1. Preview endpoint flags 8 valid, 1 duplicate email/reg, 1 invalid email
      const previewRes = await fetch(
        `${baseUrl}/api/v1/tenants/mit/imports/students/preview`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-jwt' },
          body: buildForm(),
        },
      );
      expect(previewRes.status).toBe(200);
      const preview = (await previewRes.json()) as StudentCsvPreviewReport;
      expect(preview.totalRows).toBe(10);
      expect(preview.validCount).toBe(8);
      expect(preview.duplicateEmailCount + preview.duplicateRegisterNoCount).toBe(1);
      expect(preview.malformedCount).toBe(1);
      expect(preview.malformedRows[0]?.email).toBe('invalid-email-address');
      expect(bundle.queueAdd).not.toHaveBeenCalled();

      // 2. First commit enqueues BullMQ job
      const commit1Res = await fetch(
        `${baseUrl}/api/v1/tenants/mit/imports/students/commit`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-jwt',
            'Idempotency-Key': 'verify-sample-csv-1',
          },
          body: buildForm(),
        },
      );
      expect(commit1Res.status).toBe(202);
      expect(commit1Res.headers.get('x-idempotent-replay')).toBeNull();
      const commit1Json = (await commit1Res.json()) as {
        importId: string;
        jobId: string;
        status: string;
        totalRows: number;
      };
      expect(commit1Json.status).toBe('QUEUED');
      expect(commit1Json.totalRows).toBe(10);
      expect(bundle.queueAdd).toHaveBeenCalledTimes(1);

      // 3. Re-running commit with same Idempotency-Key replays cached response without re-enqueuing
      const commit2Res = await fetch(
        `${baseUrl}/api/v1/tenants/mit/imports/students/commit`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-jwt',
            'Idempotency-Key': 'verify-sample-csv-1',
          },
          body: buildForm(),
        },
      );
      expect(commit2Res.status).toBe(202);
      expect(commit2Res.headers.get('x-idempotent-replay')).toBe('true');
      const commit2Json = (await commit2Res.json()) as {
        importId: string;
        jobId: string;
        status: string;
        totalRows: number;
      };
      expect(commit2Json).toEqual(commit1Json);
      expect(bundle.queueAdd).toHaveBeenCalledTimes(1);

      // 4. Reusing same Idempotency-Key with a DIFFERENT CSV file returns 409 Conflict (Defect 4A)
      const diffCsvForm = new FormData();
      diffCsvForm.append(
        'file',
        new Blob(
          [
            Buffer.from(
              'registerNo,email,displayName\n22CS999,other@mit.edu,Other Student\n',
              'utf8',
            ),
          ],
          { type: 'text/csv' },
        ),
        'sample-students.csv',
      );
      const conflictRes = await fetch(
        `${baseUrl}/api/v1/tenants/mit/imports/students/commit`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-jwt',
            'Idempotency-Key': 'verify-sample-csv-1',
          },
          body: diffCsvForm,
        },
      );
      expect(conflictRes.status).toBe(409);
      expect(bundle.queueAdd).toHaveBeenCalledTimes(1);

      // 5. Concurrent commits with the same Idempotency-Key enqueue BullMQ at most once (Defect 4A)
      // Keep the first queue enqueue open briefly so both HTTP requests genuinely overlap in flight.
      bundle.queueAdd.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve({ id: 'job-roster-2' });
            }, 25);
          }),
      );
      const buildConcurrentForm = (): FormData => {
        const form = new FormData();
        form.append(
          'file',
          new Blob([csvBuffer], { type: 'text/csv' }),
          'sample-students.csv',
        );
        return form;
      };
      const [conc1, conc2] = await Promise.all([
        fetch(`${baseUrl}/api/v1/tenants/mit/imports/students/commit`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-jwt',
            'Idempotency-Key': 'concurrent-sample-csv-1',
          },
          body: buildConcurrentForm(),
        }),
        fetch(`${baseUrl}/api/v1/tenants/mit/imports/students/commit`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer admin-jwt',
            'Idempotency-Key': 'concurrent-sample-csv-1',
          },
          body: buildConcurrentForm(),
        }),
      ]);
      const concStatuses = [conc1.status, conc2.status].sort((a, b) => a - b);
      expect(concStatuses).toEqual([202, 409]);
      expect(bundle.queueAdd).toHaveBeenCalledTimes(2);

      // 6. Service-level concurrent commits (without Redis) still reject concurrent in-flight reservation with 409
      bundle.queueAdd.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve({ id: 'job-roster-3' });
            }, 25);
          }),
      );
      const csvText = csvBuffer.toString('utf8');
      const [svc1, svc2] = await Promise.allSettled([
        bundle.service.commitStudentCsvImport('mit', 'cadmin-1', Role.COLLEGE_ADMIN, {
          csvContent: csvText,
          fileName: 'sample-students.csv',
          mimeType: 'text/csv',
          byteSize: csvBuffer.byteLength,
          sendInvitationEmails: true,
          idempotencyKey: 'svc-concurrent-1',
        }),
        bundle.service.commitStudentCsvImport('mit', 'cadmin-1', Role.COLLEGE_ADMIN, {
          csvContent: csvText,
          fileName: 'sample-students.csv',
          mimeType: 'text/csv',
          byteSize: csvBuffer.byteLength,
          sendInvitationEmails: true,
          idempotencyKey: 'svc-concurrent-1',
        }),
      ]);
      const svcFulfilled = [svc1, svc2].filter((r) => r.status === 'fulfilled');
      const svcRejected = [svc1, svc2].filter((r) => r.status === 'rejected');
      expect(svcFulfilled).toHaveLength(1);
      expect(svcRejected).toHaveLength(1);
      expect((svcRejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictException,
      );
      expect(bundle.queueAdd).toHaveBeenCalledTimes(3);
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);

  it('revokes SECTION mentor access after batch transfer without toSectionId (2A) and enforces mentor assignment on transfer history endpoint (2B)', async () => {
    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });
    store.seedDoc('tenants/mit/batches', 'batch-1', {
      id: 'batch-1',
      tenantId: 'mit',
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/batches', 'batch-2', {
      id: 'batch-2',
      tenantId: 'mit',
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/sections', 'sec-1', {
      id: 'sec-1',
      tenantId: 'mit',
      batchId: 'batch-1',
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('users', 'cadmin-1', {
      email: 'cadmin@mit.edu',
      displayName: 'Admin',
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/memberships', 'cadmin-1', {
      id: 'cadmin-1',
      tenantId: 'mit',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('users', 'mentor-assigned', {
      email: 'ma@mit.edu',
      displayName: 'Assigned Mentor',
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/memberships', 'mentor-assigned', {
      id: 'mentor-assigned',
      tenantId: 'mit',
      role: Role.MENTOR,
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('users', 'mentor-unassigned', {
      email: 'mu@mit.edu',
      displayName: 'Unassigned Mentor',
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/memberships', 'mentor-unassigned', {
      id: 'mentor-unassigned',
      tenantId: 'mit',
      role: Role.MENTOR,
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/students', 'stu-2a', {
      id: 'stu-2a',
      tenantId: 'mit',
      userId: 'stu-2a',
      registerNo: '22CS200',
      email: 'stu2a@mit.edu',
      displayName: 'Student 2A',
      batchId: 'batch-1',
      sectionId: 'sec-1',
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/memberships', 'stu-2a', {
      id: 'stu-2a',
      tenantId: 'mit',
      userId: 'stu-2a',
      role: Role.STUDENT,
      status: AccountStatus.ACTIVE,
      batch: 'batch-1',
      section: 'sec-1',
    });

    const bundle = makeServiceBundle(store);
    const adminReq = makeAdminReq('mit');

    // Assign section mentor to sec-1
    await bundle.controller.assignMentor(adminReq, 'mit', {
      mentorUid: 'mentor-assigned',
      scopeType: MentorAssignmentScope.SECTION,
      targetId: 'sec-1',
    });

    await expect(
      bundle.service.assertMentorCanAccessStudent('mit', 'mentor-assigned', 'stu-2a'),
    ).resolves.toBeDefined();

    // Transfer student to batch-2 WITHOUT specifying toSectionId -> must clear old sectionId and revoke section mentor visibility
    const transferred = await bundle.controller.transferStudent(adminReq, 'mit', 'stu-2a', {
      toBatchId: 'batch-2',
      reason: 'Cross-batch transfer without section',
    });
    expect(transferred.student.batchId).toBe('batch-2');
    expect(transferred.student.sectionId).toBeUndefined();
    expect(store.getDoc('tenants/mit/students', 'stu-2a')?.['sectionId']).toBeUndefined();
    expect(store.getDoc('tenants/mit/memberships', 'stu-2a')?.['section']).toBeUndefined();

    await expect(
      bundle.service.assertMentorCanAccessStudent('mit', 'mentor-assigned', 'stu-2a'),
    ).rejects.toThrow(ForbiddenException);

    // Re-assign mentor-assigned directly to student and check HTTP transfer-history endpoint (Defect 2B)
    await bundle.controller.assignMentor(adminReq, 'mit', {
      mentorUid: 'mentor-assigned',
      scopeType: MentorAssignmentScope.STUDENT,
      targetId: 'stu-2a',
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) =>
        Promise.resolve({
          uid:
            token === 'assigned-mentor-jwt'
              ? 'mentor-assigned'
              : 'mentor-unassigned',
        }),
      ),
    } as unknown as admin.auth.Auth);

    const reflector = new Reflector();
    const firebaseAdminMock = {
      getApp: () => ({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;

    @Module({
      controllers: [AcademicsController],
      providers: [
        { provide: AcademicsRepository, useValue: bundle.repo },
        { provide: AcademicsService, useValue: bundle.service },
        {
          provide: AcademicsController,
          useFactory: () => new AcademicsController(bundle.service),
        },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: bundle.firestore },
        { provide: AuditLogService, useValue: bundle.auditService },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new FirebaseAuthGuard(reflector, firebaseAdminMock, bundle.firestore),
        },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new TenantRbacGuard(reflector, bundle.firestore, bundle.auditService),
        },
      ],
    })
    class TestMentorTransfersHttpModule {}

    const app = await NestFactory.create(TestMentorTransfersHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const httpServer = app.getHttpServer() as {
        address: () => { port: number };
      };
      const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

      const unassignedRes = await fetch(
        `${baseUrl}/api/v1/tenants/mit/students/stu-2a/transfers`,
        {
          headers: { Authorization: 'Bearer unassigned-mentor-jwt' },
        },
      );
      expect(unassignedRes.status).toBe(403);

      const assignedRes = await fetch(
        `${baseUrl}/api/v1/tenants/mit/students/stu-2a/transfers`,
        {
          headers: { Authorization: 'Bearer assigned-mentor-jwt' },
        },
      );
      expect(assignedRes.status).toBe(200);
      const history = (await assignedRes.json()) as Array<{ reason: string }>;
      expect(history).toHaveLength(1);
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);

  it('validates CSV contents, default batch/section options consistency, seat quota, and option-change conflicts on commit', async () => {
    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'spark-free', // 250 activeUsers quota
    });
    const periodKey = new Date().toISOString().slice(0, 7);
    store.seedDoc('tenantUsage', `mit_${periodKey}`, {
      tenantId: 'mit',
      periodKey,
      activeUsersCount: 249, // 1 seat remaining
      submissionsCount: 0,
      aiRequestsCount: 0,
      storageBytesUsed: 0,
      computeSecondsUsed: 0,
    });
    store.seedDoc('tenants/mit/batches', 'batch-2026', {
      id: 'batch-2026',
      tenantId: 'mit',
      status: AcademicEntityStatus.ACTIVE,
    });
    store.seedDoc('tenants/mit/sections', 'sec-a', {
      id: 'sec-a',
      tenantId: 'mit',
      batchId: 'batch-2026',
      status: AcademicEntityStatus.ACTIVE,
    });

    const bundle = makeServiceBundle(store);

    // 1. Rejects binary/null-byte content disguised as CSV
    await expect(
      bundle.service.previewStudentCsvImport('mit', {
        csvContent: 'registerNo,email,displayName\n\u0000bad',
        fileName: 'binary.csv',
        mimeType: 'text/csv',
        byteSize: 40,
      }),
    ).rejects.toThrow(BadRequestException);

    // 2. Rejects missing required CSV columns
    await expect(
      bundle.service.previewStudentCsvImport('mit', {
        csvContent: 'foo,bar\n1,2',
        fileName: 'missing-cols.csv',
        mimeType: 'text/csv',
        byteSize: 12,
      }),
    ).rejects.toThrow(BadRequestException);

    // 3. Preview applies validated defaultBatchId & defaultSectionId
    const validCsv = [
      'registerNo,email,displayName',
      '22CS01,a@mit.edu,Alice',
      '22CS02,b@mit.edu,Bob',
    ].join('\n');
    const preview = await bundle.service.previewStudentCsvImport('mit', {
      csvContent: validCsv,
      fileName: 'roster.csv',
      mimeType: 'text/csv',
      byteSize: Buffer.byteLength(validCsv),
      defaultBatchId: 'batch-2026',
      defaultSectionId: 'sec-a',
      sendInvitationEmails: false,
    });
    expect(preview.validRows[0]?.batch).toBe('batch-2026');
    expect(preview.validRows[0]?.section).toBe('sec-a');
    expect(preview.appliedOptions).toEqual({
      defaultBatchId: 'batch-2026',
      defaultSectionId: 'sec-a',
      sendInvitationEmails: false,
    });
    expect(preview.quota.exceedsQuota).toBe(true); // 2 valid > 1 remaining

    // 4. Commit enforces full validCount against remaining seats and releases reservation on failure
    await expect(
      bundle.service.commitStudentCsvImport('mit', 'cadmin-1', Role.COLLEGE_ADMIN, {
        csvContent: validCsv,
        fileName: 'roster.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(validCsv),
        defaultBatchId: 'batch-2026',
        defaultSectionId: 'sec-a',
        sendInvitationEmails: false,
        idempotencyKey: 'quota-fail-key',
      }),
    ).rejects.toThrow();
    expect(bundle.queueAdd).not.toHaveBeenCalled();

    // 5. All-malformed CSV commit is rejected cleanly (NO_VALID_ROSTER_ROWS)
    const badOnlyCsv = 'registerNo,email,displayName\n22CS09,bad-email,NoGood';
    await expect(
      bundle.service.commitStudentCsvImport('mit', 'cadmin-1', Role.COLLEGE_ADMIN, {
        csvContent: badOnlyCsv,
        fileName: 'bad.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(badOnlyCsv),
        sendInvitationEmails: true,
        idempotencyKey: 'zero-valid-key',
      }),
    ).rejects.toThrow(BadRequestException);

    // 6. Commit within quota succeeds, and reusing Idempotency-Key with modified options throws ConflictException
    const singleCsv = 'registerNo,email,displayName\n22CS01,a@mit.edu,Alice';
    await bundle.service.commitStudentCsvImport(
      'mit',
      'cadmin-1',
      Role.COLLEGE_ADMIN,
      {
        csvContent: singleCsv,
        fileName: 'one.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(singleCsv),
        defaultBatchId: 'batch-2026',
        defaultSectionId: 'sec-a',
        sendInvitationEmails: false,
        idempotencyKey: 'opts-locked-key',
      },
    );
    await expect(
      bundle.service.commitStudentCsvImport('mit', 'cadmin-1', Role.COLLEGE_ADMIN, {
        csvContent: singleCsv,
        fileName: 'one.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(singleCsv),
        defaultBatchId: 'batch-2026',
        defaultSectionId: 'sec-a',
        sendInvitationEmails: true, // Changed silently!
        idempotencyKey: 'opts-locked-key',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('validates CSV rows and tenant quota BEFORE claiming an idempotency reservation', async () => {
    const store = new InMemoryTenantHierarchyFirestore();
    store.seedDoc('tenants', 'mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'spark-free', // 250 activeUsers quota
    });
    const periodKey = new Date().toISOString().slice(0, 7);
    store.seedDoc('tenantUsage', `mit_${periodKey}`, {
      tenantId: 'mit',
      periodKey,
      activeUsersCount: 249, // 1 seat remaining
      submissionsCount: 0,
      aiRequestsCount: 0,
      storageBytesUsed: 0,
      computeSecondsUsed: 0,
    });

    const bundle = makeServiceBundle(store);
    const repo = (bundle.service as unknown as {
      repo: {
        claimOrGetQueuedImport: (...args: unknown[]) => Promise<unknown>;
        findImportRecord: (tenantId: string, importId: string) => Promise<Record<string, unknown> | null>;
      };
    }).repo;
    const claimSpy = vi.spyOn(repo, 'claimOrGetQueuedImport');

    // 1. Zero valid rows must reject WITHOUT claiming reservation
    const badOnlyCsv = 'registerNo,email,displayName\n22CS09,bad-email,BadRow';
    await expect(
      bundle.service.commitStudentCsvImport('mit', 'cadmin-1', Role.COLLEGE_ADMIN, {
        csvContent: badOnlyCsv,
        fileName: 'bad.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(badOnlyCsv),
        sendInvitationEmails: true,
        idempotencyKey: 'preflight-zero-key',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(claimSpy).not.toHaveBeenCalled();

    // 2. Quota-exceeded valid rows must reject WITHOUT claiming reservation
    const twoValidCsv = [
      'registerNo,email,displayName',
      '22CS01,a@mit.edu,Alice',
      '22CS02,b@mit.edu,Bob',
    ].join('\n');
    await expect(
      bundle.service.commitStudentCsvImport('mit', 'cadmin-1', Role.COLLEGE_ADMIN, {
        csvContent: twoValidCsv,
        fileName: 'over-quota.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(twoValidCsv),
        sendInvitationEmails: true,
        idempotencyKey: 'preflight-quota-key',
      }),
    ).rejects.toThrow();
    expect(claimSpy).not.toHaveBeenCalled();
    expect(bundle.queueAdd).not.toHaveBeenCalled();

    // Caller can fix the CSV and reuse the previously failed key immediately since nothing was claimed
    const oneValidCsv = 'registerNo,email,displayName\n22CS01,a@mit.edu,Alice';
    const firstValid = await bundle.service.commitStudentCsvImport(
      'mit',
      'cadmin-1',
      Role.COLLEGE_ADMIN,
      {
        csvContent: oneValidCsv,
        fileName: 'one-valid.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(oneValidCsv),
        sendInvitationEmails: true,
        idempotencyKey: 'preflight-quota-key',
      },
    );
    expect(firstValid.status).toBe('QUEUED');
    expect(claimSpy).toHaveBeenCalledTimes(1);
    expect(bundle.queueAdd).toHaveBeenCalledTimes(1);

    // 3. Even if activeUsersCount later hits quota, exact idempotent replay of an already-queued import succeeds without re-enqueuing
    store.seedDoc('tenantUsage', `mit_${periodKey}`, {
      tenantId: 'mit',
      periodKey,
      activeUsersCount: 250,
      submissionsCount: 0,
      aiRequestsCount: 0,
      storageBytesUsed: 0,
      computeSecondsUsed: 0,
    });
    const replay = await bundle.service.commitStudentCsvImport(
      'mit',
      'cadmin-1',
      Role.COLLEGE_ADMIN,
      {
        csvContent: oneValidCsv,
        fileName: 'one-valid.csv',
        mimeType: 'text/csv',
        byteSize: Buffer.byteLength(oneValidCsv),
        sendInvitationEmails: true,
        idempotencyKey: 'preflight-quota-key',
      },
    );
    expect(replay.importId).toBe(firstValid.importId);
    expect(bundle.queueAdd).toHaveBeenCalledTimes(1);
  });
});
