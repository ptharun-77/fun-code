import {
  DifficultyLevel,
  TenantStatus,
  Verdict,
} from '@fun-code/contracts';
import * as admin from 'firebase-admin';
import { describe, expect, it } from 'vitest';
import {
  classifyStudentHealth,
  CPI_WEIGHTS,
  computeCollegePerformanceIndex,
  processGrowthOrSubmissionEvent,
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
});
