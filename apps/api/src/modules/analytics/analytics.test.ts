import 'reflect-metadata';
import {
  AccountStatus,
  DifficultyLevel,
  MentorAssignmentScope,
  Role,
  TenantStatus,
} from '@fun-code/contracts';
import { Module } from '@nestjs/common';
import { APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import { AcademicsRepository } from '../academics/academics.repository';
import { AcademicsService } from '../academics/academics.service';
import { FirebaseAuthGuard } from '../identity-auth/guards/firebase-auth.guard';
import { TenantRbacGuard } from '../identity-auth/guards/tenant-rbac.guard';
import { GrowthScoreService } from '../intelligence/growth-score.service';
import { RecommendationService } from '../intelligence/recommendation.service';
import { AuditLogService } from '../platform-ops/audit-log.service';
import {
  AnalyticsController,
  Student360Controller,
} from './analytics.controller';
import {
  AnalyticsService,
  escapeCsvCell,
} from './analytics.service';

class MaterializedOnlyInMemoryFirestore {
  private readonly cols = new Map<string, Map<string, Record<string, unknown>>>();
  public readonly accessedRootCollections: string[] = [];

  private getMap(path: string): Map<string, Record<string, unknown>> {
    let map = this.cols.get(path);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      this.cols.set(path, map);
    }
    return map;
  }

  seed(colPath: string, id: string, data: Record<string, unknown>): void {
    this.getMap(colPath).set(id, structuredClone(data));
  }

  asFirestoreService(): FirestoreService {
    const makeCol = (colPath: string): admin.firestore.CollectionReference => {
      const map = this.getMap(colPath);
      const makeDoc = (id: string) =>
        ({
          id,
          path: `${colPath}/${id}`,
          collection: (sub: string) => makeCol(`${colPath}/${id}/${sub}`),
          get: () =>
            Promise.resolve({
              exists: map.has(id),
              id,
              data: () => map.get(id),
            }),
          set: (payload: Record<string, unknown>, opts?: { merge?: boolean }) => {
            const prev = opts?.merge ? (map.get(id) ?? {}) : {};
            map.set(id, { ...prev, ...structuredClone(payload) });
            return Promise.resolve();
          },
        }) as unknown as admin.firestore.DocumentReference;

      const makeQuery = (filters: Array<{ field: string; value: unknown }>) =>
        ({
          where: (field: string, _op: string, value: unknown) =>
            makeQuery([...filters, { field, value }]),
          limit: () => makeQuery(filters),
          get: () => {
            const docs = Array.from(map.entries())
              .filter(([, d]) => filters.every((f) => d[f.field] === f.value))
              .map(([id, d]) => ({ id, data: () => d }));
            return Promise.resolve({ docs });
          },
        }) as unknown as admin.firestore.Query;

      return {
        doc: (id?: string) => makeDoc(id ?? 'auto-1'),
        where: (field: string, _op: string, value: unknown) =>
          makeQuery([{ field, value }]),
        get: () => makeQuery([]).get(),
      } as unknown as admin.firestore.CollectionReference;
    };

    return {
      serverTimestamp: () => '2026-12-21T00:00:00.000Z',
      normalizeTimestamp: (v: unknown) =>
        typeof v === 'string' ? v : '2026-12-21T00:00:00.000Z',
      collection: (name: string) => {
        this.accessedRootCollections.push(name);
        if (
          ['submissions', 'growthEvents', 'activityEvents', 'problems'].includes(
            name,
          )
        ) {
          throw new Error(
            `Forbidden raw collection scan on "${name}" during dashboard read`,
          );
        }
        return makeCol(name);
      },
      runTransaction: async <T>(
        fn: (tx: admin.firestore.Transaction) => Promise<T>,
      ) => {
        const tx = {
          get: (ref: admin.firestore.DocumentReference) => ref.get(),
          set: (
            ref: admin.firestore.DocumentReference,
            d: Record<string, unknown>,
            opts?: admin.firestore.SetOptions,
          ) => {
            void (opts ? ref.set(d, opts) : ref.set(d));
            return tx;
          },
        } as unknown as admin.firestore.Transaction;
        return fn(tx);
      },
    } as unknown as FirestoreService;
  }
}

describe('AnalyticsModule (Materialized Dashboard APIs & RBAC)', () => {
  it('reads ONLY materialized snapshots across all 5 endpoints and enforces strict RBAC + export auditing', async () => {
    const store = new MaterializedOnlyInMemoryFirestore();

    // Tenants, users, memberships
    store.seed('tenants', 'mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });

    const seedMember = (uid: string, role: Role, globalRole?: Role) => {
      store.seed('users', uid, {
        id: uid,
        email: `${uid}@mit.edu`,
        displayName: uid,
        status: AccountStatus.ACTIVE,
        ...(globalRole ? { globalRole } : {}),
      });
      if (!globalRole) {
        store.seed('tenants/mit/memberships', uid, {
          id: uid,
          tenantId: 'mit',
          userId: uid,
          role,
          status: AccountStatus.ACTIVE,
        });
      }
    };

    seedMember('stu-1', Role.STUDENT);
    seedMember('stu-2', Role.STUDENT);
    seedMember('mentor-1', Role.MENTOR);
    seedMember('mentor-unassigned', Role.MENTOR);
    seedMember('cadmin-1', Role.COLLEGE_ADMIN);
    seedMember('padmin-1', Role.PLATFORM_ADMIN, Role.PLATFORM_ADMIN);

    store.seed('tenants/mit/students', 'stu-1', {
      id: 'stu-1',
      tenantId: 'mit',
      userId: 'stu-1',
      registerNo: '22CS001',
      email: 'stu1@mit.edu',
      displayName: 'Alice',
      batchId: 'batch-1',
      sectionId: 'sec-a',
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/mit/mentorAssignments', 'assign-1', {
      id: 'assign-1',
      tenantId: 'mit',
      mentorUid: 'mentor-1',
      scopeType: MentorAssignmentScope.BATCH,
      targetId: 'batch-1',
      active: true,
    });

    // Materialized snapshots
    store.seed('users/stu-1/skillSnapshots', 'arrays-hashing', {
      id: 'arrays-hashing',
      userId: 'stu-1',
      tenantId: 'mit',
      skillId: 'arrays-hashing',
      masteryScore: 52,
      confidence: 'HIGH',
      evidenceCount: 9,
      solvedCount: 9,
      attemptCount: 9,
      distinctEasySolved: 9,
      distinctMediumSolved: 0,
      distinctHardSolved: 0,
      solvedProblemIds: ['p1', 'p2'],
      attemptedProblemIds: ['p1', 'p2'],
      recentVerdicts: {},
      recentFailureCount: 0,
      consecutiveSuccessCount: 5,
      averageCodeQuality: 92,
      updatedAt: '2026-12-21T00:00:00.000Z',
    });

    store.seed('tenants/mit/studentSnapshots', 'stu-1', {
      id: 'stu-1',
      tenantId: 'mit',
      userId: 'stu-1',
      displayName: 'Alice',
      departmentId: 'dept-cse',
      batchId: 'batch-1',
      sectionId: 'sec-a',
      growthScore: 76.5,
      confidence: 'HIGH',
      evidenceCount: 9,
      healthState: 'HEALTHY',
      healthReasons: ['Consistent 5-day streak'],
      skillMasteryMap: { 'arrays-hashing': 52 },
      solvedByDifficulty: {
        [DifficultyLevel.EASY]: 9,
        [DifficultyLevel.MEDIUM]: 0,
        [DifficultyLevel.HARD]: 0,
      },
      totalSubmissions: 9,
      acceptedSubmissions: 9,
      streakDays: 5,
      contestScore: 60,
      assessmentScore: 75,
      courseCompletionRate: 70,
      recentVerdicts: {},
      lastActiveAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
    });

    store.seed('tenants/mit/analyticsSnapshots', 'overview', {
      id: 'overview',
      tenantId: 'mit',
      tenantName: 'MIT Engineering',
      totalStudents: 10,
      activeStudents: 8,
      totalSubmissionsProcessed: 120,
      acceptedSubmissionsProcessed: 96,
      departmentHeatmaps: {
        'dept-cse': {
          'arrays-hashing': { avgMastery: 52, learnerCount: 8, masterySum: 416 },
        },
      },
      batchHeatmaps: {},
      skillSummaryMap: {},
      skillGapHeatmap: [
        {
          skillId: 'dynamic-programming',
          avgMastery: 28,
          gapScore: 72,
          learnerCount: 8,
          lowMasteryCount: 6,
        },
      ],
      weakSkills: [
        {
          skillId: 'dynamic-programming',
          avgMastery: 28,
          gapScore: 72,
          learnerCount: 8,
          lowMasteryCount: 6,
        },
      ],
      assignmentCompletion: {
        completedCount: 40,
        totalAssignedCount: 50,
        completionRate: 80,
      },
      collegePerformanceIndex: {
        version: '1.0.0',
        normalizedScore: 74.2,
        eligible: true,
        minimumSampleSize: 5,
        actualSampleSize: 8,
        components: {
          avgSkill: 65,
          growth: 76.5,
          courseCompletion: 80,
          contest: 60,
          assessment: 75,
          participation: 80,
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
      _sums: { avgSkillSum: 520 },
      updatedAt: '2026-12-21T00:00:00.000Z',
    });

    store.seed('platformAnalytics', 'overview', {
      id: 'overview',
      globalKpis: {
        totalTenants: 1,
        activeTenants: 1,
        totalStudents: 10,
        activeStudents: 8,
        totalSubmissionsProcessed: 120,
        avgGrowthScore: 76.5,
        avgPassRate: 80,
      },
      topColleges: [
        {
          tenantId: 'mit',
          tenantName: 'MIT Engineering',
          cpiScore: 74.2,
          activeStudents: 8,
          totalStudents: 10,
          avgGrowthScore: 76.5,
          passRate: 80,
        },
      ],
      tenantSummaries: {},
      systemHealth: {
        status: 'HEALTHY',
        analyticsPipelineStatus: 'ACTIVE',
        totalEventsProcessed: 120,
      },
      updatedAt: '2026-12-21T00:00:00.000Z',
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) =>
        Promise.resolve({ uid: token.replace(/-jwt$/, '') }),
      ),
    } as unknown as admin.auth.Auth);

    const fsService = store.asFirestoreService();
    const auditRecord = vi.fn().mockResolvedValue({ id: 'aud-exp-1' });
    const auditService = {
      record: auditRecord,
      recordEmergencyAccess: vi.fn(),
    } as unknown as AuditLogService;
    const academicsRepo = new AcademicsRepository(fsService);
    const academicsService = {
      assertMentorCanAccessStudent: vi.fn(
        async (tenantId: string, mentorUid: string, studentId: string) => {
          const assignments = await academicsRepo.listMentorAssignments(
            tenantId,
            { mentorUid, activeOnly: true },
          );
          const stu = await academicsRepo.findStudentRecord(tenantId, studentId);
          const ok =
            Boolean(stu) &&
            assignments.some(
              (a) =>
                (a.scopeType === MentorAssignmentScope.BATCH &&
                  a.targetId === stu?.batchId) ||
                (a.scopeType === MentorAssignmentScope.STUDENT &&
                  a.targetId === studentId),
            );
          if (!ok || !stu) {
            throw new (await import('@nestjs/common')).ForbiddenException(
              'Mentor denied',
            );
          }
          return stu;
        },
      ),
    } as unknown as AcademicsService;

    const growthScoreService = new GrowthScoreService();
    const recommendationService = new RecommendationService(
      fsService,
      academicsRepo,
      auditService,
    );
    const analyticsService = new AnalyticsService(
      fsService,
      academicsRepo,
      academicsService,
      growthScoreService,
      recommendationService,
      auditService,
    );

    const reflector = new Reflector();
    const firebaseAdminMock = {
      getApp: () => ({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;

    @Module({
      controllers: [AnalyticsController, Student360Controller],
      providers: [
        { provide: AnalyticsService, useValue: analyticsService },
        {
          provide: AnalyticsController,
          useFactory: () => new AnalyticsController(analyticsService),
        },
        {
          provide: Student360Controller,
          useFactory: () => new Student360Controller(analyticsService),
        },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: fsService },
        { provide: AuditLogService, useValue: auditService },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new FirebaseAuthGuard(reflector, firebaseAdminMock, fsService),
        },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new TenantRbacGuard(reflector, fsService, auditService),
        },
      ],
    })
    class TestAnalyticsHttpModule {}

    const app = await NestFactory.create(TestAnalyticsHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const httpServer = app.getHttpServer() as {
        address: () => { port: number };
      };
      const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

      // 1. GET /students/:studentId/360 RBAC: self OK, peer 403, assigned mentor OK, unassigned mentor 403, college admin OK
      const self360 = await fetch(`${baseUrl}/api/v1/students/stu-1/360`, {
        headers: { Authorization: 'Bearer stu-1-jwt', 'x-tenant-id': 'mit' },
      });
      expect(self360.status).toBe(200);
      const selfJson = (await self360.json()) as {
        materialized: boolean;
        snapshot: { growthScore: number };
        recommendations: unknown[];
      };
      expect(selfJson.materialized).toBe(true);
      expect(selfJson.snapshot.growthScore).toBe(76.5);
      expect(selfJson.recommendations.length).toBeGreaterThan(0);

      const peer360 = await fetch(`${baseUrl}/api/v1/students/stu-1/360`, {
        headers: { Authorization: 'Bearer stu-2-jwt', 'x-tenant-id': 'mit' },
      });
      expect(peer360.status).toBe(403);

      const unassignedMentor360 = await fetch(
        `${baseUrl}/api/v1/students/stu-1/360`,
        {
          headers: {
            Authorization: 'Bearer mentor-unassigned-jwt',
            'x-tenant-id': 'mit',
          },
        },
      );
      expect(unassignedMentor360.status).toBe(403);

      const assignedMentor360 = await fetch(
        `${baseUrl}/api/v1/students/stu-1/360`,
        {
          headers: { Authorization: 'Bearer mentor-1-jwt', 'x-tenant-id': 'mit' },
        },
      );
      expect(assignedMentor360.status).toBe(200);

      // 2. GET /analytics/mentor/overview (passes through real skillMasteryMap)
      const mentorOverviewRes = await fetch(
        `${baseUrl}/api/v1/analytics/mentor/overview`,
        {
          headers: { Authorization: 'Bearer mentor-1-jwt', 'x-tenant-id': 'mit' },
        },
      );
      expect(mentorOverviewRes.status).toBe(200);
      const mentorOverviewJson = (await mentorOverviewRes.json()) as {
        totalAssignedStudents: number;
        summaryCounts: Record<string, number>;
        students: Array<{
          studentId: string;
          healthState: string;
          reasons: string[];
          skillMasteryMap?: Record<string, number>;
        }>;
      };
      expect(mentorOverviewJson.totalAssignedStudents).toBe(1);
      expect(mentorOverviewJson.summaryCounts['HEALTHY']).toBe(1);
      expect(mentorOverviewJson.students[0]?.reasons).toContain(
        'Consistent 5-day streak',
      );
      expect(mentorOverviewJson.students[0]?.skillMasteryMap).toEqual({
        'arrays-hashing': 52,
      });

      // 3. GET /analytics/tenants/:tenantId/overview (strips internal _sums)
      const tenantOverviewRes = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/mit/overview`,
        {
          headers: { Authorization: 'Bearer cadmin-1-jwt' },
        },
      );
      expect(tenantOverviewRes.status).toBe(200);
      const tenantOverviewJson = (await tenantOverviewRes.json()) as Record<
        string,
        unknown
      >;
      expect(tenantOverviewJson['_sums']).toBeUndefined();
      expect(
        (tenantOverviewJson['weakSkills'] as Array<{ skillId: string }>)[0]
          ?.skillId,
      ).toBe('dynamic-programming');

      // 4. GET /analytics/platform/overview (Super/Platform Admin only)
      const deniedPlatform = await fetch(
        `${baseUrl}/api/v1/analytics/platform/overview`,
        {
          headers: { Authorization: 'Bearer cadmin-1-jwt' },
        },
      );
      expect(deniedPlatform.status).toBe(403);

      const platformRes = await fetch(
        `${baseUrl}/api/v1/analytics/platform/overview`,
        {
          headers: { Authorization: 'Bearer padmin-1-jwt' },
        },
      );
      expect(platformRes.status).toBe(200);
      const platformJson = (await platformRes.json()) as {
        topColleges: Array<{ tenantId: string }>;
      };
      expect(platformJson.topColleges[0]?.tenantId).toBe('mit');

      // 5. GET /analytics/tenants/:tenantId/export?format=csv (strictly rolechecked & audited)
      const deniedExport = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/mit/export?format=csv`,
        {
          headers: { Authorization: 'Bearer mentor-1-jwt' },
        },
      );
      expect(deniedExport.status).toBe(403);

      const exportRes = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/mit/export?format=csv`,
        {
          headers: { Authorization: 'Bearer cadmin-1-jwt' },
        },
      );
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('content-type')).toContain('text/csv');
      const csvText = await exportRes.text();
      expect(csvText).toContain('TENANT_SUMMARY,mit,overview,MIT Engineering');
      expect(csvText).toContain('STUDENT_SNAPSHOT,mit,stu-1,Alice');
      expect(auditRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TENANT_ANALYTICS_EXPORTED',
          tenantId: 'mit',
          actorId: 'cadmin-1',
        }),
      );

      // Cross-tenant isolation: College Admin of 'mit' cannot inspect a student outside 'mit'
      store.seed('users/foreign-stu/skillSnapshots', 'arrays-hashing', {
        id: 'arrays-hashing',
        userId: 'foreign-stu',
        tenantId: 'stanford',
        skillId: 'arrays-hashing',
        masteryScore: 90,
        confidence: 'HIGH',
        evidenceCount: 12,
        solvedCount: 12,
        attemptCount: 12,
        distinctEasySolved: 4,
        distinctMediumSolved: 4,
        distinctHardSolved: 4,
        solvedProblemIds: [],
        attemptedProblemIds: [],
        recentVerdicts: {},
        recentFailureCount: 0,
        consecutiveSuccessCount: 12,
        averageCodeQuality: 95,
        updatedAt: '2026-12-21T00:00:00.000Z',
      });
      const foreignStudent360 = await fetch(
        `${baseUrl}/api/v1/students/foreign-stu/360`,
        {
          headers: { Authorization: 'Bearer cadmin-1-jwt', 'x-tenant-id': 'mit' },
        },
      );
      expect(foreignStudent360.status).toBe(404);

      // Verify zero raw collection scans happened across all 5 dashboard endpoints
      expect(store.accessedRootCollections).not.toContain('submissions');
      expect(store.accessedRootCollections).not.toContain('growthEvents');
      expect(store.accessedRootCollections).not.toContain('activityEvents');
      expect(store.accessedRootCollections).not.toContain('problems');
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);

  it('neutralizes CSV formula injection prefixes while preserving RFC-4180 quoting and normal numeric/text cells', async () => {
    expect(escapeCsvCell('=HYPERLINK("http://evil.example","Click")')).toBe(
      '"\'=HYPERLINK(""http://evil.example"",""Click"")"',
    );
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@SUM(1,1)')).toBe('"\'@SUM(1,1)"');
    expect(escapeCsvCell('   =1+1')).toBe("'   =1+1");
    expect(escapeCsvCell('\t=cmd|calc')).toBe("'\t=cmd|calc");
    expect(escapeCsvCell('\u0000+1')).toBe("'\u0000+1");
    expect(escapeCsvCell('MIT Engineering')).toBe('MIT Engineering');
    expect(escapeCsvCell('Doe, "Alice"\r\nNext')).toBe(
      '"Doe, ""Alice""\r\nNext"',
    );
    expect(escapeCsvCell(0)).toBe('0');
    expect(escapeCsvCell(84.5)).toBe('84.5');
    expect(escapeCsvCell(-5)).toBe('-5');

    const store = new MaterializedOnlyInMemoryFirestore();
    store.seed('tenants', 'mit', { id: 'mit', status: TenantStatus.ACTIVE });
    store.seed('tenants/mit/analyticsSnapshots', 'overview', {
      id: 'overview',
      tenantId: 'mit',
      tenantName: '=HYPERLINK("https://evil.example","MIT")',
      totalStudents: 2,
      activeStudents: 2,
      totalSubmissionsProcessed: 5,
      acceptedSubmissionsProcessed: 4,
      passRate: 80,
      avgGrowthScore: 76.5,
      departmentHeatmap: [],
      batchHeatmap: [],
      skillGapHeatmap: [],
      weakSkills: [
        {
          skillId: '\t=SUM(1,2)',
          avgMastery: 35.5,
          gapScore: 64.5,
          learnerCount: 2,
          lowMasteryCount: 1,
        },
      ],
      assignmentCompletion: {
        completedCount: 1,
        totalAssignedCount: 1,
        completionRate: 100,
      },
      collegePerformanceIndex: {
        version: '1.0.0',
        normalizedScore: 78.25,
        eligible: true,
        minimumSampleSize: 1,
        actualSampleSize: 2,
        components: {
          avgSkill: 70,
          growth: 76.5,
          courseCompletion: 100,
          contest: 50,
          assessment: 70,
          participation: 100,
          consistency: 80,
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
      updatedAt: '2026-12-21T00:00:00.000Z',
    });
    store.seed('tenants/mit/studentSnapshots', 'stu-inj', {
      userId: 'stu-inj',
      tenantId: 'mit',
      displayName: '   @SUM(1,1), "Bob"\nLine2',
      departmentId: '+cmd',
      batchId: '-2026',
      growthScore: 88.5,
      confidence: 'HIGH',
      healthState: 'HEALTHY',
      updatedAt: '2026-12-21T00:00:00.000Z',
    });

    const fsService = store.asFirestoreService();
    const auditService = {
      record: vi.fn().mockResolvedValue({ id: 'aud-csv-1' }),
    } as unknown as AuditLogService;
    const academicsRepo = new AcademicsRepository(fsService);
    const service = new AnalyticsService(
      fsService,
      academicsRepo,
      { assertMentorCanAccessStudent: vi.fn() } as unknown as AcademicsService,
      new GrowthScoreService(),
      new RecommendationService(fsService, academicsRepo, auditService),
      auditService,
    );

    const csv = await service.exportTenantAnalyticsCsv(
      'mit',
      'cadmin-1',
      Role.COLLEGE_ADMIN,
    );
    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'recordType,tenantId,id,label,departmentId,batchId,growthScore,confidence,healthState,cpiScore,avgMastery,updatedAt',
    );
    expect(csv).toContain(
      '"\'=HYPERLINK(""https://evil.example"",""MIT"")"',
    );
    expect(csv).toContain("'\t=SUM(1,2)");
    expect(csv).toContain('"\'   @SUM(1,1), ""Bob""\nLine2"');
    expect(csv).toContain(",'+cmd,'-2026,88.5,HIGH,HEALTHY,,,2026-12-21T00:00:00.000Z");
    expect(csv).toContain(',78.25,,2026-12-21T00:00:00.000Z');
  });

  it('enforces tenant isolation, anti-IDOR boundaries, and verified global-role access across analytics endpoints', async () => {
    const store = new MaterializedOnlyInMemoryFirestore();
    store.seed('tenants', 'tenant-a', {
      id: 'tenant-a',
      status: TenantStatus.ACTIVE,
    });
    store.seed('tenants', 'tenant-b', {
      id: 'tenant-b',
      status: TenantStatus.ACTIVE,
    });

    store.seed('users', 'cadmin-a', {
      uid: 'cadmin-a',
      email: 'cadmin-a@a.edu',
      displayName: 'Admin A',
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/tenant-a/memberships', 'cadmin-a', {
      uid: 'cadmin-a',
      tenantId: 'tenant-a',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });

    store.seed('users', 'coord-a', {
      uid: 'coord-a',
      email: 'coord-a@a.edu',
      displayName: 'Coordinator A',
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/tenant-a/memberships', 'coord-a', {
      uid: 'coord-a',
      tenantId: 'tenant-a',
      role: Role.COLLEGE_COORDINATOR,
      status: AccountStatus.ACTIVE,
    });

    store.seed('users', 'padmin-global', {
      uid: 'padmin-global',
      email: 'padmin@platform.io',
      displayName: 'Platform Admin',
      globalRole: Role.PLATFORM_ADMIN,
      status: AccountStatus.ACTIVE,
    });

    store.seed('users', 'stu-b', {
      uid: 'stu-b',
      email: 'stu-b@b.edu',
      displayName: 'Student B',
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/tenant-b/memberships', 'stu-b', {
      uid: 'stu-b',
      tenantId: 'tenant-b',
      role: Role.STUDENT,
      status: AccountStatus.ACTIVE,
    });

    for (const [tenantId, name] of [
      ['tenant-a', 'College A'],
      ['tenant-b', 'College B'],
    ] as const) {
      store.seed(`tenants/${tenantId}/analyticsSnapshots`, 'overview', {
        id: 'overview',
        tenantId,
        tenantName: name,
        totalStudents: 1,
        activeStudents: 1,
        totalSubmissionsProcessed: 2,
        acceptedSubmissionsProcessed: 2,
        passRate: 100,
        avgGrowthScore: 80,
        departmentHeatmap: [],
        batchHeatmap: [],
        skillGapHeatmap: [],
        weakSkills: [],
        assignmentCompletion: {
          completedCount: 1,
          totalAssignedCount: 1,
          completionRate: 100,
        },
        collegePerformanceIndex: {
          version: '1.0.0',
          normalizedScore: 82,
          eligible: false,
          minimumSampleSize: 5,
          actualSampleSize: 1,
          components: {
            avgSkill: 80,
            growth: 80,
            courseCompletion: 100,
            contest: 50,
            assessment: 80,
            participation: 100,
            consistency: 80,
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
        updatedAt: '2026-12-21T00:00:00.000Z',
      });
    }

    store.seed('tenants/tenant-b/studentSnapshots', 'stu-b', {
      userId: 'stu-b',
      tenantId: 'tenant-b',
      displayName: 'Student B',
      growthScore: 80,
      confidence: 'MEDIUM',
      totalSubmissions: 2,
      acceptedSubmissions: 2,
      solvedByDifficulty: { EASY: 2, MEDIUM: 0, HARD: 0 },
      recentVerdicts: { ACCEPTED: 2 },
      skillMasteryMap: { 'arrays-hashing': 55 },
      streakDays: 2,
      healthState: 'HEALTHY',
      healthReasons: [],
      updatedAt: '2026-12-21T00:00:00.000Z',
    });

    store.seed('platformAnalytics', 'overview', {
      id: 'overview',
      globalKpis: {
        totalTenants: 2,
        activeTenants: 2,
        totalStudents: 2,
        activeStudents: 2,
        totalSubmissionsProcessed: 4,
        avgGrowthScore: 80,
        avgPassRate: 100,
      },
      topColleges: [],
      tenantSummaries: {},
      systemHealth: {
        status: 'HEALTHY',
        analyticsPipelineStatus: 'ACTIVE',
        totalEventsProcessed: 4,
      },
      updatedAt: '2026-12-21T00:00:00.000Z',
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) =>
        Promise.resolve({ uid: token.replace(/-jwt$/, '') }),
      ),
    } as unknown as admin.auth.Auth);

    const fsService = store.asFirestoreService();
    const auditRecord = vi.fn().mockResolvedValue({ id: 'aud-iso-1' });
    const auditService = {
      record: auditRecord,
      recordEmergencyAccess: vi.fn(),
    } as unknown as AuditLogService;
    const academicsRepo = new AcademicsRepository(fsService);
    const academicsService = {
      assertMentorCanAccessStudent: vi.fn(),
    } as unknown as AcademicsService;
    const analyticsService = new AnalyticsService(
      fsService,
      academicsRepo,
      academicsService,
      new GrowthScoreService(),
      new RecommendationService(fsService, academicsRepo, auditService),
      auditService,
    );

    const reflector = new Reflector();
    const firebaseAdminMock = {
      getApp: () => ({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;

    @Module({
      controllers: [AnalyticsController, Student360Controller],
      providers: [
        { provide: AnalyticsService, useValue: analyticsService },
        {
          provide: AnalyticsController,
          useFactory: () => new AnalyticsController(analyticsService),
        },
        {
          provide: Student360Controller,
          useFactory: () => new Student360Controller(analyticsService),
        },
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: fsService },
        { provide: AuditLogService, useValue: auditService },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new FirebaseAuthGuard(reflector, firebaseAdminMock, fsService),
        },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new TenantRbacGuard(reflector, fsService, auditService),
        },
      ],
    })
    class TenantIsolationHttpModule {}

    const app = await NestFactory.create(TenantIsolationHttpModule);
    app.useLogger(false);
    app.setGlobalPrefix('api/v1');
    await app.listen(0);

    try {
      const httpServer = app.getHttpServer() as {
        address: () => { port: number };
      };
      const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

      // 1. College Admin A requests Tenant A overview -> allowed
      const adminAOwn = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-a/overview`,
        { headers: { Authorization: 'Bearer cadmin-a-jwt' } },
      );
      expect(adminAOwn.status).toBe(200);

      // 2. College Admin A requests Tenant B overview -> denied
      const adminACross = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-b/overview`,
        { headers: { Authorization: 'Bearer cadmin-a-jwt' } },
      );
      expect(adminACross.status).toBe(403);

      // 3. College Admin A exports Tenant A -> allowed
      const adminAExportOwn = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-a/export?format=csv`,
        { headers: { Authorization: 'Bearer cadmin-a-jwt' } },
      );
      expect(adminAExportOwn.status).toBe(200);

      // 4. College Admin A exports Tenant B -> denied
      const adminAExportCross = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-b/export?format=csv`,
        { headers: { Authorization: 'Bearer cadmin-a-jwt' } },
      );
      expect(adminAExportCross.status).toBe(403);

      // 5. College Coordinator A requests Tenant B -> denied
      const coordACross = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-b/overview`,
        { headers: { Authorization: 'Bearer coord-a-jwt' } },
      );
      expect(coordACross.status).toBe(403);

      // 6. Forged x-tenant-id header -> denied
      const forgedHeaderStudent360 = await fetch(
        `${baseUrl}/api/v1/students/stu-b/360`,
        {
          headers: {
            Authorization: 'Bearer cadmin-a-jwt',
            'x-tenant-id': 'tenant-b',
          },
        },
      );
      expect(forgedHeaderStudent360.status).toBe(403);

      const forgedHeaderMentorOverview = await fetch(
        `${baseUrl}/api/v1/analytics/mentor/overview`,
        {
          headers: {
            Authorization: 'Bearer cadmin-a-jwt',
            'x-tenant-id': 'tenant-b',
          },
        },
      );
      expect(forgedHeaderMentorOverview.status).toBe(403);

      const forgedHeaderWithCrossUrl = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-b/overview`,
        {
          headers: {
            Authorization: 'Bearer cadmin-a-jwt',
            'x-tenant-id': 'tenant-a',
          },
        },
      );
      expect(forgedHeaderWithCrossUrl.status).toBe(403);

      // 7. Verified Platform Admin global access -> allowed (without membership or forged header)
      const padminPlatform = await fetch(
        `${baseUrl}/api/v1/analytics/platform/overview`,
        { headers: { Authorization: 'Bearer padmin-global-jwt' } },
      );
      expect(padminPlatform.status).toBe(200);

      const padminTenantB = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-b/overview`,
        { headers: { Authorization: 'Bearer padmin-global-jwt' } },
      );
      expect(padminTenantB.status).toBe(200);

      const padminExportTenantB = await fetch(
        `${baseUrl}/api/v1/analytics/tenants/tenant-b/export?format=csv`,
        { headers: { Authorization: 'Bearer padmin-global-jwt' } },
      );
      expect(padminExportTenantB.status).toBe(200);

      // 8. Platform-scope dashboard CSV export (global admins only, audited, formula-safe)
      store.seed('platformAnalytics', 'overview', {
        id: 'overview',
        globalKpis: {
          totalTenants: 2,
          activeTenants: 2,
          totalStudents: 2,
          activeStudents: 2,
          totalSubmissionsProcessed: 4,
          avgGrowthScore: 80,
          avgPassRate: 100,
        },
        topColleges: [
          {
            tenantId: 'tenant-a',
            tenantName: '=CMD|calc',
            cpiScore: 85.5,
            activeStudents: 1,
            totalStudents: 1,
            avgGrowthScore: 80,
            passRate: 100,
          },
        ],
        tenantSummaries: {},
        systemHealth: {
          status: 'HEALTHY',
          analyticsPipelineStatus: 'ACTIVE',
          totalEventsProcessed: 4,
        },
        updatedAt: '2026-12-21T00:00:00.000Z',
      });

      const deniedPlatformExport = await fetch(
        `${baseUrl}/api/v1/analytics/platform/export?format=csv`,
        { headers: { Authorization: 'Bearer cadmin-a-jwt' } },
      );
      expect(deniedPlatformExport.status).toBe(403);

      const padminPlatformExport = await fetch(
        `${baseUrl}/api/v1/analytics/platform/export?format=csv`,
        { headers: { Authorization: 'Bearer padmin-global-jwt' } },
      );
      expect(padminPlatformExport.status).toBe(200);
      expect(padminPlatformExport.headers.get('content-type')).toContain(
        'text/csv',
      );
      const platformCsv = await padminPlatformExport.text();
      expect(platformCsv).toContain('PLATFORM_SUMMARY,platform,global');
      expect(platformCsv).toContain("COLLEGE_RANKING,tenant,tenant-a,'=CMD|calc");
      expect(auditRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PLATFORM_ANALYTICS_EXPORTED',
          tenantId: 'global',
          actorId: 'padmin-global',
        }),
      );
    } finally {
      await app.close();
      vi.restoreAllMocks();
    }
  }, 30_000);
});
