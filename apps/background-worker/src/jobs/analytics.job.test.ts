import {
  AccountStatus,
  DifficultyLevel,
  TenantStatus,
  Verdict,
} from '@fun-code/contracts';
import * as admin from 'firebase-admin';
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_STUDENT_WINDOW_DAYS,
  classifyStudentHealth,
  CPI_WEIGHTS,
  computeCollegePerformanceIndex,
  MAX_RECENT_PROBLEM_HISTORY,
  processGrowthOrSubmissionEvent,
  refreshActiveStudentWindows,
} from './analytics.job.js';

class InMemoryAnalyticsWorkerFirestore {
  public readonly docs = new Map<string, Record<string, unknown>>();
  private txQueue: Promise<void> = Promise.resolve();

  seed(path: string, data: Record<string, unknown>): void {
    this.docs.set(path, structuredClone(data));
  }

  asFirestore(): admin.firestore.Firestore {
    const makeDocRef = (fullPath: string) => ({
      id: fullPath.split('/').at(-1) ?? '',
      path: fullPath,
      get: () =>
        Promise.resolve({
          exists: this.docs.has(fullPath),
          id: fullPath.split('/').at(-1) ?? '',
          data: () => this.docs.get(fullPath),
        }),
      set: (payload: Record<string, unknown>, opts?: { merge?: boolean }) => {
        const existing = opts?.merge ? (this.docs.get(fullPath) ?? {}) : {};
        this.docs.set(fullPath, { ...existing, ...structuredClone(payload) });
        return Promise.resolve();
      },
      collection: (sub: string) => makeCol(`${fullPath}/${sub}`),
    });

    const makeCol = (colPath: string) => ({
      doc: (id: string) => makeDocRef(`${colPath}/${id}`),
      get: () => {
        const prefix = `${colPath}/`;
        const docs = Array.from(this.docs.entries())
          .filter(([key]) => {
            if (!key.startsWith(prefix)) {
              return false;
            }
            return !key.slice(prefix.length).includes('/');
          })
          .map(([key, data]) => ({
            id: key.slice(prefix.length),
            data: () => data,
          }));
        return Promise.resolve({ docs });
      },
    });

    return {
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
            get: (ref: { path: string }) =>
              Promise.resolve({
                exists: this.docs.has(ref.path),
                id: ref.path.split('/').at(-1) ?? '',
                data: () => this.docs.get(ref.path),
              }),
            set: (
              ref: { path: string },
              payload: Record<string, unknown>,
              opts?: { merge?: boolean },
            ) => {
              const existing = opts?.merge
                ? (this.docs.get(ref.path) ?? {})
                : {};
              this.docs.set(ref.path, {
                ...existing,
                ...structuredClone(payload),
              });
              return tx;
            },
          } as unknown as admin.firestore.Transaction;
          return await fn(tx);
        } finally {
          release();
        }
      },
    } as unknown as admin.firestore.Firestore;
  }
}

describe('analytics.job (Materialized Snapshots & CPI Aggregator)', () => {
  it('consumes growthEvents/submission.completed idempotently, bounds easy mastery, and guards CPI minimum sample size', async () => {
    const cpiWeightSum =
      CPI_WEIGHTS.avgSkill +
      CPI_WEIGHTS.growth +
      CPI_WEIGHTS.courseCompletion +
      CPI_WEIGHTS.contest +
      CPI_WEIGHTS.assessment +
      CPI_WEIGHTS.participation +
      CPI_WEIGHTS.consistency;
    expect(cpiWeightSum).toBeCloseTo(1, 6);

    const store = new InMemoryAnalyticsWorkerFirestore();
    store.seed('tenants/mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
    });
    store.seed('problems/prob-easy-1', {
      id: 'prob-easy-1',
      difficulty: DifficultyLevel.EASY,
      skills: ['arrays-hashing'],
    });
    store.seed('tenants/mit/students/stu-1', {
      id: 'stu-1',
      userId: 'stu-1',
      displayName: 'Alice',
      departmentId: 'dept-cse',
      batchId: 'batch-2026',
      sectionId: 'sec-a',
    });

    const db = store.asFirestore();
    const fixedNow = () => new Date('2026-12-21T10:00:00.000Z');

    // 1. First event updates user skillSnapshot, studentSnapshot, tenant overview & platform overview
    const res1 = await processGrowthOrSubmissionEvent(
      {
        submissionId: 'sub-1',
        tenantId: 'mit',
        userId: 'stu-1',
        problemId: 'prob-easy-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 10,
        totalCount: 10,
        completedAt: '2026-12-21T09:50:00.000Z',
        idempotencyKey: 'evt-sub-1',
        eventType: 'submission.completed',
        contestScore: 70,
        assessmentScore: 80,
        courseCompletionRate: 60,
        consistencyStreakDays: 5,
      },
      { db, minCpiSampleSize: 2, now: fixedNow },
    );

    expect(res1.deduplicated).toBe(false);
    expect(res1.updatedSkillIds).toEqual(['arrays-hashing']);
    expect(res1.cpiEligible).toBe(false); // 1 < minCpiSampleSize (2)
    expect(res1.cpiScore).toBeNull();

    const skill1 = store.docs.get('users/stu-1/skillSnapshots/arrays-hashing');
    expect(skill1?.['distinctEasySolved']).toBe(1);
    const firstMastery = Number(skill1?.['masteryScore']);

    // Replay same idempotencyKey -> deduplicated, no double counting
    const replay = await processGrowthOrSubmissionEvent(
      {
        submissionId: 'sub-1',
        tenantId: 'mit',
        userId: 'stu-1',
        problemId: 'prob-easy-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 10,
        totalCount: 10,
        completedAt: '2026-12-21T09:50:00.000Z',
        idempotencyKey: 'evt-sub-1',
      },
      { db, minCpiSampleSize: 2, now: fixedNow },
    );
    expect(replay.deduplicated).toBe(true);

    // Repeated easy solve of the SAME problemId with a new submission does NOT inflate distinct solves or mastery
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 'sub-2',
        tenantId: 'mit',
        userId: 'stu-1',
        problemId: 'prob-easy-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 10,
        totalCount: 10,
        completedAt: '2026-12-21T09:55:00.000Z',
        idempotencyKey: 'evt-sub-2',
      },
      { db, minCpiSampleSize: 2, now: fixedNow },
    );

    const skillAfterRepeat = store.docs.get(
      'users/stu-1/skillSnapshots/arrays-hashing',
    );
    expect(skillAfterRepeat?.['distinctEasySolved']).toBe(1);
    expect(skillAfterRepeat?.['masteryScore']).toBe(firstMastery);
    expect(Number(skillAfterRepeat?.['masteryScore'])).toBeLessThanOrEqual(55);

    // Seed second enrolled student in MIT roster
    store.seed('tenants/mit/students/stu-2', {
      id: 'stu-2',
      userId: 'stu-2',
      displayName: 'Bob',
      departmentId: 'dept-cse',
      batchId: 'batch-2026',
    });

    // Second active student unlocks CPI minimum sample size (2)
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 'sub-3',
        tenantId: 'mit',
        userId: 'stu-2',
        problemId: 'prob-hard-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 10,
        totalCount: 10,
        completedAt: '2026-12-21T09:58:00.000Z',
        idempotencyKey: 'evt-sub-3',
        skillIds: ['dynamic-programming'],
        difficulty: DifficultyLevel.HARD,
        departmentId: 'dept-cse',
        batchId: 'batch-2026',
        contestScore: 85,
        assessmentScore: 90,
        courseCompletionRate: 80,
        consistencyStreakDays: 10,
      },
      { db, minCpiSampleSize: 2, now: fixedNow },
    );

    const tenantOverview = store.docs.get(
      'tenants/mit/analyticsSnapshots/overview',
    ) as Record<string, unknown>;
    expect(tenantOverview['activeStudents']).toBe(2);
    const cpi = tenantOverview['collegePerformanceIndex'] as {
      eligible: boolean;
      normalizedScore: number | null;
      actualSampleSize: number;
    };
    expect(cpi.eligible).toBe(true);
    expect(cpi.actualSampleSize).toBe(2);
    expect(cpi.normalizedScore).toBeGreaterThan(0);

    const deptHeatmaps = tenantOverview['departmentHeatmaps'] as Record<
      string,
      Record<string, { avgMastery: number }>
    >;
    expect(deptHeatmaps['dept-cse']?.['arrays-hashing']).toBeDefined();
    expect(deptHeatmaps['dept-cse']?.['dynamic-programming']).toBeDefined();

    const platformOverview = store.docs.get('platformAnalytics/overview') as {
      topColleges: Array<{ tenantId: string }>;
      globalKpis: { totalTenants: number; activeStudents: number };
    };
    expect(platformOverview.globalKpis.totalTenants).toBe(1);
    expect(platformOverview.globalKpis.activeStudents).toBe(2);
    expect(platformOverview.topColleges[0]?.tenantId).toBe('mit');

    // Direct CPI guard test
    const guarded = computeCollegePerformanceIndex({
      avgSkill: 80,
      growth: 80,
      courseCompletion: 80,
      contest: 80,
      assessment: 80,
      participation: 80,
      consistency: 80,
      actualSampleSize: 4,
      minimumSampleSize: 5,
    });
    expect(guarded.eligible).toBe(false);
    expect(guarded.normalizedScore).toBeNull();
  }, 15_000);

  it('rejects suspended tenants without modifying snapshots', async () => {
    const store = new InMemoryAnalyticsWorkerFirestore();
    store.seed('tenants/susp', {
      id: 'susp',
      name: 'Suspended',
      status: TenantStatus.SUSPENDED,
    });

    await expect(
      processGrowthOrSubmissionEvent(
        {
          submissionId: 'sub-x',
          tenantId: 'susp',
          userId: 'stu-x',
          problemId: 'p1',
          problemVersionId: 'v1',
          verdict: Verdict.ACCEPTED,
          score: 100,
          passedCount: 1,
          totalCount: 1,
          completedAt: '2026-12-21T00:00:00.000Z',
          idempotencyKey: 'evt-x',
        },
        { db: store.asFirestore() },
      ),
    ).rejects.toThrow(/not active/);
  });

  it('classifies HEALTHY, ATTENTION, and CRITICAL student health states and rejects invalid payloads', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    const attention = classifyStudentHealth({
      growthScore: 55,
      recentFailureCount: 3,
      streakDays: 1,
      confidence: 'MEDIUM',
      lastActiveAt: '2026-12-13T00:00:00.000Z',
      now,
    });
    expect(attention.state).toBe('ATTENTION');
    expect(attention.reasons.length).toBeGreaterThanOrEqual(2);

    const critical = classifyStudentHealth({
      growthScore: 32,
      recentFailureCount: 5,
      streakDays: 0,
      confidence: 'HIGH',
      lastActiveAt: '2026-12-01T00:00:00.000Z',
      now,
    });
    expect(critical.state).toBe('CRITICAL');
    expect(critical.reasons.some((r) => r.includes('Inactive for 20 days'))).toBe(
      true,
    );

    const store = new InMemoryAnalyticsWorkerFirestore();
    await expect(
      processGrowthOrSubmissionEvent(
        {
          submissionId: 'sub-bad',
          tenantId: 'mit',
          userId: 'stu-1',
        },
        { db: store.asFirestore() },
      ),
    ).rejects.toThrow();
  });

  it('bounds solvedProblemIds and attemptedProblemIds while preserving permanent deduplication, counts, and mastery', async () => {
    const store = new InMemoryAnalyticsWorkerFirestore();
    store.seed('tenants/mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
    });
    store.seed('tenants/mit/students/stu-bounded', {
      id: 'stu-bounded',
      userId: 'stu-bounded',
      departmentId: 'dept-cse',
      batchId: 'batch-2026',
      status: AccountStatus.ACTIVE,
    });

    const db = store.asFirestore();
    const fixedNow = () => new Date('2026-12-21T12:00:00.000Z');
    const totalProblems = MAX_RECENT_PROBLEM_HISTORY + 15; // 65 > 50 cap

    for (let i = 1; i <= totalProblems; i += 1) {
      await processGrowthOrSubmissionEvent(
        {
          submissionId: `sub-b-${i}`,
          tenantId: 'mit',
          userId: 'stu-bounded',
          problemId: `prob-${i}`,
          problemVersionId: 'v1',
          verdict: Verdict.ACCEPTED,
          score: 100,
          passedCount: 5,
          totalCount: 5,
          completedAt: '2026-12-21T11:00:00.000Z',
          idempotencyKey: `evt-b-${i}`,
          skillIds: ['arrays-hashing'],
          difficulty: i <= totalProblems - 5 ? DifficultyLevel.EASY : DifficultyLevel.MEDIUM,
        },
        { db, now: fixedNow },
      );
    }

    const snapBeforeRepeat = store.docs.get(
      'users/stu-bounded/skillSnapshots/arrays-hashing',
    ) as Record<string, unknown>;
    const solvedArr = snapBeforeRepeat['solvedProblemIds'] as string[];
    const attemptedArr = snapBeforeRepeat['attemptedProblemIds'] as string[];
    expect(solvedArr.length).toBe(MAX_RECENT_PROBLEM_HISTORY);
    expect(attemptedArr.length).toBe(MAX_RECENT_PROBLEM_HISTORY);
    // Oldest problem 'prob-1' was evicted from the bounded preview arrays
    expect(solvedArr).not.toContain('prob-1');
    expect(attemptedArr).not.toContain('prob-1');
    expect(snapBeforeRepeat['distinctEasySolved']).toBe(totalProblems - 5);
    expect(snapBeforeRepeat['distinctMediumSolved']).toBe(5);
    expect(snapBeforeRepeat['solvedCount']).toBe(totalProblems);
    expect(snapBeforeRepeat['attemptCount']).toBe(totalProblems);
    const masteryAfter65 = Number(snapBeforeRepeat['masteryScore']);

    // Reprocess exact same submission (idempotencyKey) -> no-op
    const dedupReplay = await processGrowthOrSubmissionEvent(
      {
        submissionId: 'sub-b-1',
        tenantId: 'mit',
        userId: 'stu-bounded',
        problemId: 'prob-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: '2026-12-21T11:00:00.000Z',
        idempotencyKey: 'evt-b-1',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.EASY,
      },
      { db, now: fixedNow },
    );
    expect(dedupReplay.deduplicated).toBe(true);

    // Submit a brand new accepted submission for evicted 'prob-1':
    // bounded array no longer has 'prob-1', yet permanent marker prevents inflating distinct counts!
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 'sub-b-repeat-evicted',
        tenantId: 'mit',
        userId: 'stu-bounded',
        problemId: 'prob-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: '2026-12-21T11:30:00.000Z',
        idempotencyKey: 'evt-b-repeat-evicted',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.EASY,
      },
      { db, now: fixedNow },
    );

    const snapAfterRepeat = store.docs.get(
      'users/stu-bounded/skillSnapshots/arrays-hashing',
    ) as Record<string, unknown>;
    expect((snapAfterRepeat['solvedProblemIds'] as string[]).length).toBe(
      MAX_RECENT_PROBLEM_HISTORY,
    );
    expect((snapAfterRepeat['attemptedProblemIds'] as string[]).length).toBe(
      MAX_RECENT_PROBLEM_HISTORY,
    );
    expect(snapAfterRepeat['distinctEasySolved']).toBe(totalProblems - 5);
    expect(snapAfterRepeat['distinctMediumSolved']).toBe(5);
    expect(snapAfterRepeat['solvedCount']).toBe(totalProblems + 1);
    expect(snapAfterRepeat['attemptCount']).toBe(totalProblems + 1);
    expect(snapAfterRepeat['evidenceCount']).toBe(totalProblems);
    expect(Number(snapAfterRepeat['masteryScore'])).toBe(masteryAfter65);
  }, 15_000);

  it('computes totalStudents from enrollment roster, activeStudents within 30d window, ignores non-enrolled users, and syncs platform KPIs', async () => {
    const store = new InMemoryAnalyticsWorkerFirestore();
    store.seed('tenants/t-acc', {
      id: 't-acc',
      name: 'Accurate College',
      status: TenantStatus.ACTIVE,
    });

    // 3 authoritatively enrolled students (1 with active event, 1 with stale event, 1 with no activity)
    // plus 1 withdrawn/deleted record that must NOT count toward enrolled totalStudents.
    store.seed('tenants/t-acc/students/stu-active', {
      id: 'stu-active',
      userId: 'stu-active',
      status: AccountStatus.ACTIVE,
      departmentId: 'cse',
      batchId: 'b26',
    });
    store.seed('tenants/t-acc/students/stu-idle', {
      id: 'stu-idle',
      userId: 'stu-idle',
      status: AccountStatus.ACTIVE,
      departmentId: 'cse',
      batchId: 'b26',
    });
    store.seed('tenants/t-acc/students/stu-stale', {
      id: 'stu-stale',
      userId: 'stu-stale',
      status: AccountStatus.ACTIVE,
      departmentId: 'cse',
      batchId: 'b26',
    });
    store.seed('tenants/t-acc/students/stu-withdrawn', {
      id: 'stu-withdrawn',
      userId: 'stu-withdrawn',
      status: AccountStatus.DELETED,
      departmentId: 'cse',
      batchId: 'b26',
    });

    const db = store.asFirestore();
    const now = () => new Date('2026-12-21T12:00:00.000Z');

    // Case 1 & 2: Enrolled student with qualifying activity + enrolled stu-idle with NO activity
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 's1',
        tenantId: 't-acc',
        userId: 'stu-active',
        problemId: 'p1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: '2026-12-20T12:00:00.000Z',
        idempotencyKey: 'k-s1',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.MEDIUM,
      },
      { db, minCpiSampleSize: 1, now },
    );

    // Case 4: Duplicate/additional events from the SAME student keep distinct activeStudents = 1
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 's2',
        tenantId: 't-acc',
        userId: 'stu-active',
        problemId: 'p2',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: '2026-12-21T10:00:00.000Z',
        idempotencyKey: 'k-s2',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.MEDIUM,
      },
      { db, minCpiSampleSize: 1, now },
    );

    // Replay same idempotency key does NOT increment global/tenant submissions
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 's2',
        tenantId: 't-acc',
        userId: 'stu-active',
        problemId: 'p2',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: '2026-12-21T10:00:00.000Z',
        idempotencyKey: 'k-s2',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.MEDIUM,
      },
      { db, minCpiSampleSize: 1, now },
    );

    // Case 5: Enrolled student with activity OUTSIDE the 30-day window (45 days old)
    const outsideWindowIso = new Date(
      now().getTime() - (ACTIVE_STUDENT_WINDOW_DAYS + 15) * 24 * 60 * 60 * 1000,
    ).toISOString();
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 's-stale',
        tenantId: 't-acc',
        userId: 'stu-stale',
        problemId: 'p3',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: outsideWindowIso,
        idempotencyKey: 'k-s-stale',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.EASY,
      },
      { db, minCpiSampleSize: 1, now },
    );

    // Case 3: Non-enrolled user with qualifying timestamp must NOT affect totalStudents or activeStudents
    await processGrowthOrSubmissionEvent(
      {
        submissionId: 's-outsider',
        tenantId: 't-acc',
        userId: 'outsider-99',
        problemId: 'p4',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: '2026-12-21T11:30:00.000Z',
        idempotencyKey: 'k-outsider',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.HARD,
      },
      { db, minCpiSampleSize: 1, now },
    );

    const tenantOverview = store.docs.get(
      'tenants/t-acc/analyticsSnapshots/overview',
    ) as Record<string, unknown>;
    expect(tenantOverview['totalStudents']).toBe(3);
    expect(tenantOverview['activeStudents']).toBe(1);
    expect(tenantOverview['totalSubmissionsProcessed']).toBe(3);
    expect(tenantOverview['acceptedSubmissionsProcessed']).toBe(3);

    const platformOverview = store.docs.get('platformAnalytics/overview') as {
      globalKpis: {
        totalStudents: number;
        activeStudents: number;
        totalSubmissionsProcessed: number;
      };
      topColleges: Array<{
        tenantId: string;
        totalStudents: number;
        activeStudents: number;
      }>;
    };
    expect(platformOverview.globalKpis.totalStudents).toBe(3);
    expect(platformOverview.globalKpis.activeStudents).toBe(1);
    expect(platformOverview.globalKpis.totalSubmissionsProcessed).toBe(3);
    expect(platformOverview.topColleges[0]?.totalStudents).toBe(3);
    expect(platformOverview.topColleges[0]?.activeStudents).toBe(1);
  }, 15_000);

  it('expires stale 30-day activeStudents via scheduled refresh without any new growth events while preserving totalStudents', async () => {
    const store = new InMemoryAnalyticsWorkerFirestore();
    store.seed('tenants/t-exp', {
      id: 't-exp',
      name: 'Expiry College',
      status: TenantStatus.ACTIVE,
    });
    store.seed('tenants/t-exp/students/stu-1', {
      id: 'stu-1',
      userId: 'stu-1',
      status: AccountStatus.ACTIVE,
      departmentId: 'cse',
      batchId: 'b26',
    });
    store.seed('tenants/t-exp/students/stu-2', {
      id: 'stu-2',
      userId: 'stu-2',
      status: AccountStatus.ACTIVE,
      departmentId: 'cse',
      batchId: 'b26',
    });

    const db = store.asFirestore();
    const day0 = () => new Date('2026-12-01T10:00:00.000Z');

    await processGrowthOrSubmissionEvent(
      {
        submissionId: 'sub-day0',
        tenantId: 't-exp',
        userId: 'stu-1',
        problemId: 'prob-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 100,
        passedCount: 5,
        totalCount: 5,
        completedAt: '2026-12-01T09:55:00.000Z',
        idempotencyKey: 'k-day0',
        skillIds: ['arrays-hashing'],
        difficulty: DifficultyLevel.MEDIUM,
      },
      { db, minCpiSampleSize: 1, now: day0 },
    );

    const beforeExpiry = store.docs.get(
      'tenants/t-exp/analyticsSnapshots/overview',
    ) as Record<string, unknown>;
    expect(beforeExpiry['totalStudents']).toBe(2);
    expect(beforeExpiry['activeStudents']).toBe(1);
    expect(
      (beforeExpiry['collegePerformanceIndex'] as { eligible: boolean })
        .eligible,
    ).toBe(true);

    // Advance time by 31 days (> 30d window) WITHOUT any new growth events
    const day31 = () => new Date('2027-01-01T12:00:00.000Z');
    const refreshRes = await refreshActiveStudentWindows({
      db,
      minCpiSampleSize: 1,
      now: day31,
    });

    expect(refreshRes).toEqual({
      tenantsChecked: 1,
      tenantsUpdated: 1,
      expiredStudentsRemoved: 1,
      platformUpdated: true,
    });

    const afterExpiry = store.docs.get(
      'tenants/t-exp/analyticsSnapshots/overview',
    ) as Record<string, unknown>;
    expect(afterExpiry['totalStudents']).toBe(2);
    expect(afterExpiry['activeStudents']).toBe(0);
    const expiredCpi = afterExpiry['collegePerformanceIndex'] as {
      eligible: boolean;
      normalizedScore: number | null;
      actualSampleSize: number;
    };
    expect(expiredCpi.eligible).toBe(false);
    expect(expiredCpi.normalizedScore).toBeNull();
    expect(expiredCpi.actualSampleSize).toBe(0);

    const platformOverview = store.docs.get('platformAnalytics/overview') as {
      globalKpis: { totalStudents: number; activeStudents: number };
      topColleges: Array<{
        tenantId: string;
        totalStudents: number;
        activeStudents: number;
      }>;
    };
    expect(platformOverview.globalKpis.totalStudents).toBe(2);
    expect(platformOverview.globalKpis.activeStudents).toBe(0);
    expect(platformOverview.topColleges[0]?.activeStudents).toBe(0);
    expect(platformOverview.topColleges[0]?.totalStudents).toBe(2);

    // Running refresh again immediately is an idempotent no-op
    const secondRefresh = await refreshActiveStudentWindows({
      db,
      minCpiSampleSize: 1,
      now: day31,
    });
    expect(secondRefresh.tenantsUpdated).toBe(0);
    expect(secondRefresh.expiredStudentsRemoved).toBe(0);
  });
});
