import 'reflect-metadata';
import {
  AccountStatus,
  CheckerType,
  DifficultyLevel,
  ProblemCompletionStatus,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVisibility,
  Role,
} from '@fun-code/contracts';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Module,
  NotFoundException,
} from '@nestjs/common';
import { APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type {
  AppRequest,
  VerifiedAuthContext,
} from '../../common/types/request-context';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import { FirebaseAuthGuard } from '../identity-auth/guards/firebase-auth.guard';
import { TenantRbacGuard } from '../identity-auth/guards/tenant-rbac.guard';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { ProblemsController } from './problems.controller';
import { ProblemsRepository } from './problems.repository';
import { ProblemsService } from './problems.service';
import { STARTER_PROBLEMS } from './starter-problems.data';

class InMemoryHierarchicalFirestore {
  private readonly cols = new Map<string, Map<string, Record<string, unknown>>>();
  private seq = 0;

  private getColMap(path: string): Map<string, Record<string, unknown>> {
    let map = this.cols.get(path);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      this.cols.set(path, map);
    }
    return map;
  }

  public seedDoc(path: string, id: string, data: Record<string, unknown>): void {
    this.getColMap(path).set(id, structuredClone(data));
  }

  public getDoc(path: string, id: string): Record<string, unknown> | undefined {
    const val = this.getColMap(path).get(id);
    return val ? structuredClone(val) : undefined;
  }

  public createFirestoreService(): FirestoreService {
    const resolveValue = (v: unknown): unknown => {
      if (v === '__SERVER_TS__') {
        this.seq += 1;
        return new Date(1_766_000_000_000 + this.seq * 1000);
      }
      return v;
    };

    const resolveObj = (
      input: Record<string, unknown>,
    ): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(input)) {
        out[k] = resolveValue(v);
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
      const map = this.getColMap(colPath);

      const makeDocRef = (id: string): admin.firestore.DocumentReference => {
        const ref = {
          id,
          path: `${colPath}/${id}`,
          collection: (sub: string) => makeCol(`${colPath}/${id}/${sub}`),
          get: () => Promise.resolve(makeSnap(id, map.get(id), ref)),
          set: (payload: Record<string, unknown>) => {
            map.set(id, resolveObj(payload));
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
        } as unknown as admin.firestore.DocumentReference;
        return ref;
      };

      interface QueryState {
        wheres: Array<{ field: string; op: string; value: unknown }>;
        orderField?: string;
        orderDir?: 'asc' | 'desc';
        afterId?: string;
        limitVal?: number;
      }

      const buildQuery = (state: QueryState): admin.firestore.Query =>
        ({
          where: (field: string, op: string, value: unknown) =>
            buildQuery({
              ...state,
              wheres: [...state.wheres, { field, op, value }],
            }),
          orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') =>
            buildQuery({ ...state, orderField: field, orderDir: dir }),
          startAfter: (snap: admin.firestore.DocumentSnapshot) =>
            buildQuery({ ...state, afterId: snap.id }),
          limit: (n: number) => buildQuery({ ...state, limitVal: n }),
          get: () => {
            let entries = Array.from(map.entries()).map(([id, data]) => ({
              id,
              data,
            }));
            for (const w of state.wheres) {
              if (w.op === '==') {
                entries = entries.filter((e) => e.data[w.field] === w.value);
              }
            }
            if (state.orderField) {
              const field = state.orderField;
              const dir = state.orderDir === 'desc' ? -1 : 1;
              entries.sort((a, b) => {
                const av = a.data[field];
                const bv = b.data[field];
                const aNorm =
                  av instanceof Date
                    ? av.getTime()
                    : typeof av === 'string' || typeof av === 'number'
                      ? String(av)
                      : '';
                const bNorm =
                  bv instanceof Date
                    ? bv.getTime()
                    : typeof bv === 'string' || typeof bv === 'number'
                      ? String(bv)
                      : '';
                if (typeof aNorm === 'number' && typeof bNorm === 'number') {
                  return (aNorm - bNorm) * dir;
                }
                return String(aNorm).localeCompare(String(bNorm)) * dir;
              });
            }
            if (state.afterId) {
              const idx = entries.findIndex((e) => e.id === state.afterId);
              if (idx >= 0) {
                entries = entries.slice(idx + 1);
              }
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
        doc: (id?: string) => {
          const docId = id ?? `auto-${++this.seq}`;
          return makeDocRef(docId);
        },
        where: (field: string, op: string, value: unknown) =>
          buildQuery({ wheres: [{ field, op, value }] }),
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
        const tx = {
          get: (ref: admin.firestore.DocumentReference) => ref.get(),
          set: (
            ref: admin.firestore.DocumentReference,
            data: Record<string, unknown>,
          ) => {
            void ref.set(data);
            return tx;
          },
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
      normalizeTimestamp: (v: unknown) =>
        v instanceof Date
          ? v.toISOString()
          : typeof v === 'string'
            ? v
            : new Date(1_766_000_000_000).toISOString(),
    } as unknown as FirestoreService;
  }
}

const PLATFORM_ADMIN: VerifiedAuthContext = {
  uid: 'platform-admin-1',
  email: 'admin@funcode.dev',
  displayName: 'Platform Admin',
  accountStatus: AccountStatus.ACTIVE,
  globalRole: Role.PLATFORM_ADMIN,
};

const CONTENT_REVIEWER: VerifiedAuthContext = {
  uid: 'reviewer-1',
  email: 'reviewer@funcode.dev',
  displayName: 'Content Reviewer',
  accountStatus: AccountStatus.ACTIVE,
  globalRole: Role.CONTENT_REVIEWER,
};

const STUDENT_USER: VerifiedAuthContext = {
  uid: 'student-1',
  email: 'student@college.edu',
  displayName: 'Student One',
  accountStatus: AccountStatus.ACTIVE,
};

const COLLEGE_ADMIN_USER: VerifiedAuthContext = {
  uid: 'college-admin-1',
  email: 'cadmin@college.edu',
  displayName: 'College Admin',
  accountStatus: AccountStatus.ACTIVE,
};

function seedStarterData(store: InMemoryHierarchicalFirestore): void {
  const now = new Date('2026-12-20T00:00:00.000Z');
  for (let i = 0; i < STARTER_PROBLEMS.length; i++) {
    const p = STARTER_PROBLEMS[i];
    if (!p) continue;
    const ts = new Date(now.getTime() + i * 1000);
    store.seedDoc('problems', p.id, {
      id: p.id,
      tenantId: 'platform',
      problemNumber: p.problemNumber,
      slug: p.slug,
      title: p.title,
      difficulty: p.difficulty,
      visibility: p.visibility,
      status: p.status,
      tags: p.tags,
      skills: p.skills,
      supportedLanguages: p.supportedLanguages,
      submissionsCount: p.submissionsCount,
      currentVersionId: 'v1',
      authorId: 'seed-admin',
      isPublic: true,
      publishedAt: ts.toISOString(),
      createdAt: ts,
      updatedAt: ts,
    });
    store.seedDoc(`problems/${p.id}/versions`, 'v1', {
      id: 'v1',
      tenantId: 'platform',
      problemId: p.id,
      versionNumber: 1,
      status: ProblemStatus.PUBLISHED,
      statementMarkdown: p.statementMarkdown,
      inputFormat: p.inputFormat,
      outputFormat: p.outputFormat,
      constraintsMarkdown: p.constraintsMarkdown,
      sampleTestCases: p.sampleTestCases,
      supportedLanguages: p.supportedLanguages,
      starterCodeByLanguage: p.starterCodeByLanguage,
      timeLimitMs: p.timeLimitMs,
      memoryLimitMb: p.memoryLimitMb,
      checkerConfig: p.checkerConfig,
      createdBy: 'seed-admin',
      createdAt: ts,
      updatedAt: ts,
    });
    store.seedDoc(`problems/${p.id}/testSuites`, 'v1', {
      id: 'v1',
      serverOnly: true,
      tenantId: 'platform',
      problemId: p.id,
      problemVersionId: 'v1',
      testCases: p.hiddenTestCases,
      privateEditorialMarkdown: p.privateEditorialMarkdown,
      totalWeight: p.hiddenTestCases.reduce((s, tc) => s + tc.weight, 0),
      createdBy: 'seed-admin',
      createdAt: ts,
      updatedAt: ts,
    });
  }
}

describe('Problem CMS Backend (ContentModule)', () => {
  it('filters public problems by difficulty, topic, language, skill, completion status, and cursor pagination without leaking testSuites', async () => {
    const store = new InMemoryHierarchicalFirestore();
    seedStarterData(store);

    // Seed tenant membership & student submissions for completionStatus filtering
    store.seedDoc('tenants', 'college-1', { id: 'college-1', status: 'ACTIVE' });
    store.seedDoc('tenants/college-1/memberships', STUDENT_USER.uid, {
      userId: STUDENT_USER.uid,
      role: Role.STUDENT,
      status: AccountStatus.ACTIVE,
    });
    store.seedDoc('submissions', 'sub-1', {
      id: 'sub-1',
      tenantId: 'college-1',
      userId: STUDENT_USER.uid,
      problemId: 'prob-two-sum',
      verdict: 'ACCEPTED',
    });
    store.seedDoc('submissions', 'sub-2', {
      id: 'sub-2',
      tenantId: 'college-1',
      userId: STUDENT_USER.uid,
      problemId: 'prob-reverse-integer',
      verdict: 'WRONG_ANSWER',
    });

    const auditRecord = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const repo = new ProblemsRepository(store.createFirestoreService());
    const service = new ProblemsService(repo, {
      record: auditRecord,
    } as unknown as AuditLogService);
    const controller = new ProblemsController(service);

    // Public unauthenticated cursor pagination
    const page1 = await controller.listProblems(
      { header: () => undefined } as unknown as AppRequest,
      { limit: 4 },
    );
    expect(page1.items).toHaveLength(4);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await controller.listProblems(
      { header: () => undefined } as unknown as AppRequest,
      { limit: 4, cursor: page1.nextCursor ?? undefined },
    );
    expect(page2.items).toHaveLength(4);
    expect(page2.hasMore).toBe(true);

    const page3 = await controller.listProblems(
      { header: () => undefined } as unknown as AppRequest,
      { limit: 4, cursor: page2.nextCursor ?? undefined },
    );
    expect(page3.items).toHaveLength(2);
    expect(page3.hasMore).toBe(false);

    // Filter SQL problems by language and topic
    const sqlResults = await controller.listProblems(
      { header: () => undefined } as unknown as AppRequest,
      { limit: 20, language: 'sql', topic: 'SQL' },
    );
    expect(sqlResults.items.map((i) => i.slug).sort()).toEqual([
      'department-top-three-salaries',
      'second-highest-salary',
    ]);

    // Filter by skill
    const windowResults = await controller.listProblems(
      { header: () => undefined } as unknown as AppRequest,
      { limit: 20, skill: 'Sliding Window' },
    );
    expect(windowResults.items.map((i) => i.slug)).toEqual(['longest-substring']);

    // Filter by student completionStatus
    const studentReq = {
      auth: STUDENT_USER,
      header: (h: string) =>
        h.toLowerCase() === 'x-tenant-id' ? 'college-1' : undefined,
    } as unknown as AppRequest;

    const solved = await controller.listProblems(studentReq, {
      limit: 20,
      completionStatus: ProblemCompletionStatus.SOLVED,
    });
    expect(solved.items.map((i) => i.slug)).toEqual(['two-sum']);

    const attempted = await controller.listProblems(studentReq, {
      limit: 20,
      completionStatus: ProblemCompletionStatus.ATTEMPTED,
    });
    expect(attempted.items.map((i) => i.slug)).toEqual(['reverse-integer']);

    // Public detail endpoint: GET /api/v1/problems/two-sum NEVER leaks hidden test cases or private editorial
    const twoSumDetail = await controller.getProblem(
      { header: () => undefined } as unknown as AppRequest,
      'two-sum',
    );
    const json = JSON.stringify(twoSumDetail);
    expect(twoSumDetail.problem.slug).toBe('two-sum');
    expect(twoSumDetail.version.sampleTestCases).toHaveLength(2);
    expect(twoSumDetail.version.starterCodeByLanguage['python-3.12']).toBeDefined();
    expect(json).not.toContain('testSuites');
    expect(json).not.toContain('privateEditorial');
    expect(json).not.toContain('500000000');
    expect(json).not.toContain('-1 -2 -3 -4 -5');
    expect(json).not.toContain('isHidden');
  });

  it('enforces DRAFT -> REVIEW -> PUBLISHED -> ARCHIVED state machine, immutable published versions, and audited review/test-suite endpoints', async () => {
    const store = new InMemoryHierarchicalFirestore();
    const auditRecord = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const repo = new ProblemsRepository(store.createFirestoreService());
    const service = new ProblemsService(repo, {
      record: auditRecord,
    } as unknown as AuditLogService);
    const controller = new ProblemsController(service);

    const adminReq = {
      auth: PLATFORM_ADMIN,
      ip: '127.0.0.1',
      requestId: 'req-1',
      header: () => undefined,
    } as unknown as AppRequest;

    const reviewerReq = {
      auth: CONTENT_REVIEWER,
      ip: '127.0.0.1',
      requestId: 'req-2',
      header: () => undefined,
    } as unknown as AppRequest;

    // 1. Create problem in DRAFT
    const created = await controller.createProblem(adminReq, {
      slug: 'binary-search',
      title: 'Binary Search',
      difficulty: DifficultyLevel.EASY,
      visibility: ProblemVisibility.PUBLIC,
      status: ProblemStatus.DRAFT,
      tags: ['Binary Search'],
      skills: ['Divide and Conquer'],
      isPublic: true,
      version: {
        statementMarkdown: 'Find target index in sorted array nums.',
        inputFormat: 'n target, then n ints',
        outputFormat: 'index or -1',
        constraintsMarkdown: '1 <= n <= 10^5',
        sampleTestCases: [{ input: '3 5\n1 5 9', expectedOutput: '1' }],
        supportedLanguages: ['python-3.12', 'cpp-17'],
        starterCodeByLanguage: {
          'python-3.12': 'def solve(): pass',
          'cpp-17': 'int main() {}',
        },
        timeLimitMs: 1500,
        memoryLimitMb: 256,
        checkerConfig: { type: CheckerType.EXACT },
      },
    });
    expect(created.problem.status).toBe(ProblemStatus.DRAFT);
    expect(created.draftVersion?.versionNumber).toBe(1);

    // 2. Direct DRAFT -> PUBLISHED via PATCH is rejected
    await expect(
      controller.updateProblem(adminReq, created.problem.id, {
        status: ProblemStatus.PUBLISHED,
      }),
    ).rejects.toThrow(BadRequestException);

    // 3. Unpublished draft is NOT returned on public GET /problems/:slugOrId
    await expect(
      controller.getProblem(
        { header: () => undefined } as unknown as AppRequest,
        'binary-search',
      ),
    ).rejects.toThrow(NotFoundException);

    // 4. Move DRAFT -> IN_REVIEW
    const inReview = await controller.updateProblem(adminReq, created.problem.id, {
      status: ProblemStatus.IN_REVIEW,
    });
    expect(inReview.problem.status).toBe(ProblemStatus.IN_REVIEW);

    // 5. Request changes moves IN_REVIEW -> DRAFT (and requires reason)
    const changesRequested = await controller.reviewProblem(
      reviewerReq,
      created.problem.id,
      {
        action: ProblemReviewAction.REQUEST_CHANGES,
        reason: 'Clarify 0-based indexing in statement',
      },
    );
    expect(changesRequested.problem.status).toBe(ProblemStatus.DRAFT);

    // 6. Resubmit for review and approve
    await controller.updateProblem(adminReq, created.problem.id, {
      status: ProblemStatus.IN_REVIEW,
      version: {
        statementMarkdown:
          'Find 0-based index of target in sorted array nums, or -1.',
      },
    });
    const published = await controller.reviewProblem(
      reviewerReq,
      created.problem.id,
      {
        action: ProblemReviewAction.APPROVE,
        reason: 'Looks clean and complete',
      },
    );
    expect(published.problem.status).toBe(ProblemStatus.PUBLISHED);
    expect(published.activeVersion?.id).toBe(created.draftVersion?.id);
    expect(published.activeVersion?.status).toBe(ProblemStatus.PUBLISHED);

    const activeVersionId = published.activeVersion?.id ?? '';
    expect(activeVersionId).toBeTruthy();

    // 7. Attach strictly server-only hidden test suite (audited without leaking hidden values)
    const suite = await controller.upsertTestSuite(
      adminReq,
      created.problem.id,
      {
        problemVersionId: activeVersionId,
        testCases: [
          {
            id: 'tc-1',
            input: '3 5\n1 5 9',
            expectedOutput: '1',
            isHidden: false,
            weight: 20,
            category: 'sample',
          },
          {
            id: 'tc-2',
            input: '1 99\n42',
            expectedOutput: '-1',
            isHidden: true,
            weight: 80,
            category: 'hidden',
          },
        ],
        privateEditorialMarkdown: 'Standard binary search O(log n).',
      },
    );
    expect(suite.serverOnly).toBe(true);
    expect(
      store.getDoc(`problems/${created.problem.id}/testSuites`, suite.id)?.[
        'serverOnly'
      ],
    ).toBe(true);

    // Verify public GET NEVER leaks tc-2 or privateEditorialMarkdown
    const pubDetail = await controller.getProblem(
      { header: () => undefined } as unknown as AppRequest,
      'binary-search',
    );
    expect(JSON.stringify(pubDetail)).not.toContain('1 99\\n42');
    expect(JSON.stringify(pubDetail)).not.toContain('tc-2');
    expect(JSON.stringify(pubDetail)).not.toContain('Standard binary search');

    // 8. Editing PUBLISHED version creates a NEW draft version v2; v1 stays immutable!
    const editedPublished = await controller.updateProblem(
      adminReq,
      created.problem.id,
      {
        version: {
          statementMarkdown: 'Updated v2 statement with edge case notes.',
        },
      },
    );
    expect(editedPublished.problem.status).toBe(ProblemStatus.PUBLISHED);
    expect(editedPublished.activeVersion?.versionNumber).toBe(1);
    expect(editedPublished.activeVersion?.statementMarkdown).toContain(
      '0-based index',
    );
    expect(editedPublished.draftVersion?.versionNumber).toBe(2);
    expect(editedPublished.draftVersion?.status).toBe(ProblemStatus.DRAFT);

    // Direct repository mutation on v1 fails with ConflictException
    await expect(
      repo.updateMutableVersion(created.problem.id, activeVersionId, {
        statementMarkdown: 'tamper',
      }),
    ).rejects.toThrow(ConflictException);

    // 9. Toggle status PUBLISHED <-> ARCHIVED
    const archived = await controller.updateProblem(
      adminReq,
      created.problem.id,
      { status: ProblemStatus.ARCHIVED },
    );
    expect(archived.problem.status).toBe(ProblemStatus.ARCHIVED);

    const restored = await controller.updateProblem(
      adminReq,
      created.problem.id,
      { status: ProblemStatus.PUBLISHED },
    );
    expect(restored.problem.status).toBe(ProblemStatus.PUBLISHED);

    expect(auditRecord).toHaveBeenCalled();
    const auditActions = auditRecord.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(auditActions).toContain('PROBLEM_CREATED');
    expect(auditActions).toContain('PROBLEM_REVIEWED');
    expect(auditActions).toContain('TEST_SUITE_UPDATED');
    expect(auditActions).toContain('PROBLEM_DRAFT_VERSION_CREATED');
  });

  it('scopes College Admins strictly to local tenant problems', async () => {
    const store = new InMemoryHierarchicalFirestore();
    const auditRecord = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const repo = new ProblemsRepository(store.createFirestoreService());
    const service = new ProblemsService(repo, {
      record: auditRecord,
    } as unknown as AuditLogService);
    const controller = new ProblemsController(service);

    const collegeReq = {
      auth: COLLEGE_ADMIN_USER,
      tenantContext: {
        tenantId: 'tenant-mit',
        role: Role.COLLEGE_ADMIN,
        isEmergencyAccess: false,
      },
      header: () => undefined,
    } as unknown as AppRequest;

    // College Admin cannot create PUBLIC problem
    await expect(
      controller.createProblem(collegeReq, {
        slug: 'global-leak',
        title: 'Global Leak',
        difficulty: DifficultyLevel.EASY,
        visibility: ProblemVisibility.PUBLIC,
        status: ProblemStatus.DRAFT,
        tags: [],
        skills: [],
        isPublic: true,
      }),
    ).rejects.toThrow(ForbiddenException);

    // College Admin CAN create TENANT local problem
    const local = await controller.createProblem(collegeReq, {
      slug: 'mit-lab-1',
      title: 'MIT Lab 1',
      difficulty: DifficultyLevel.EASY,
      visibility: ProblemVisibility.TENANT,
      status: ProblemStatus.DRAFT,
      tags: ['Lab'],
      skills: ['Basics'],
      isPublic: false,
    });
    expect(local.problem.tenantId).toBe('tenant-mit');
    expect(local.problem.isPublic).toBe(false);

    // Another tenant's College Admin cannot edit it
    const otherCollegeReq = {
      auth: COLLEGE_ADMIN_USER,
      tenantContext: {
        tenantId: 'tenant-stanford',
        role: Role.COLLEGE_ADMIN,
        isEmergencyAccess: false,
      },
      header: () => undefined,
    } as unknown as AppRequest;

    await expect(
      controller.updateProblem(otherCollegeReq, local.problem.id, {
        title: 'Hijacked',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('serves GET /api/v1/problems/two-sum over HTTP without leaking hidden test cases and enforces RBAC on CMS/vault endpoints', async () => {
    const store = new InMemoryHierarchicalFirestore();
    seedStarterData(store);
    store.seedDoc('users', 'admin-uid', {
      email: 'admin@funcode.dev',
      displayName: 'Admin',
      status: AccountStatus.ACTIVE,
      globalRole: Role.PLATFORM_ADMIN,
    });
    store.seedDoc('users', 'student-uid', {
      email: 'student@college.edu',
      displayName: 'Student',
      status: AccountStatus.ACTIVE,
      globalRole: Role.STUDENT,
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) =>
        Promise.resolve({
          uid: token === 'admin-token' ? 'admin-uid' : 'student-uid',
        }),
      ),
    } as unknown as admin.auth.Auth);

    const firestoreInstance = store.createFirestoreService();
    const auditMock = {
      record: vi.fn().mockResolvedValue({ id: 'audit-http-1' }),
      recordEmergencyAccess: vi.fn(),
    };

    const reflector = new Reflector();
    const repoInstance = new ProblemsRepository(firestoreInstance);
    const serviceInstance = new ProblemsService(
      repoInstance,
      auditMock as unknown as AuditLogService,
    );
    const firebaseAdminMock = {
      getApp: () => ({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;

    @Module({
      controllers: [ProblemsController],
      providers: [
        { provide: ProblemsRepository, useValue: repoInstance },
        { provide: ProblemsService, useValue: serviceInstance },
        {
          provide: ProblemsController,
          useFactory: () => new ProblemsController(serviceInstance),
        },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: firestoreInstance },
        { provide: AuditLogService, useValue: auditMock },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new FirebaseAuthGuard(
              reflector,
              firebaseAdminMock,
              firestoreInstance,
            ),
        },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new TenantRbacGuard(
              reflector,
              firestoreInstance,
              auditMock as unknown as AuditLogService,
            ),
        },
      ],
    })
    class TestContentHttpModule {}

    const app = await NestFactory.create(TestContentHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const httpServer = app.getHttpServer() as {
        address: () => { port: number };
      };
      const address = httpServer.address();
      const baseUrl = `http://127.0.0.1:${address.port}`;

      // 1. Public GET /api/v1/problems/two-sum returns 200 and NEVER leaks hidden test cases
      const pubRes = await fetch(`${baseUrl}/api/v1/problems/two-sum`);
      expect(pubRes.status).toBe(200);
      const pubText = await pubRes.text();
      const pubJson = JSON.parse(pubText) as {
        problem: { slug: string; status: string };
        version: {
          sampleTestCases: unknown[];
          starterCodeByLanguage: Record<string, string>;
        };
      };
      expect(pubJson.problem.slug).toBe('two-sum');
      expect(pubJson.version.sampleTestCases).toHaveLength(2);
      expect(pubJson.version.starterCodeByLanguage['python-3.12']).toBeDefined();
      expect(pubText).not.toContain('testSuites');
      expect(pubText).not.toContain('privateEditorial');
      expect(pubText).not.toContain('500000000');
      expect(pubText).not.toContain('-1 -2 -3 -4 -5');
      expect(pubText).not.toContain('isHidden');

      // 2. Student cannot access hidden test suite vault or toggle problem status
      const studentVaultRes = await fetch(
        `${baseUrl}/api/v1/problems/prob-two-sum/test-suites`,
        { headers: { Authorization: 'Bearer student-token' } },
      );
      expect(studentVaultRes.status).toBe(403);

      // 3. Admin can toggle status Published -> Disabled (ARCHIVED) -> Published via PATCH
      const toggleRes = await fetch(
        `${baseUrl}/api/v1/problems/prob-two-sum`,
        {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer admin-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status: ProblemStatus.ARCHIVED }),
        },
      );
      expect(toggleRes.status).toBe(200);

      // While archived, public GET /api/v1/problems/two-sum returns 404
      const archivedGet = await fetch(`${baseUrl}/api/v1/problems/two-sum`);
      expect(archivedGet.status).toBe(404);
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);
});
