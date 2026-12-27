import 'reflect-metadata';
import {
  AccountStatus,
  DifficultyLevel,
  MentorAssignmentScope,
  Role,
  type UserSkillSnapshot,
  Verdict,
} from '@fun-code/contracts';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import { AcademicsRepository } from '../academics/academics.repository';
import { AcademicsService } from '../academics/academics.service';
import type { AuditLogService } from '../platform-ops/audit-log.service';
import {
  DEFAULT_GROWTH_SCORE_CONFIG,
  GrowthScoreService,
} from './growth-score.service';
import { IntelligenceService } from './intelligence.service';
import { RecommendationService } from './recommendation.service';
import { SEED_SKILL_GRAPH } from './skill-graph.data';

class InMemoryIntelligenceFirestore {
  private readonly cols = new Map<string, Map<string, Record<string, unknown>>>();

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

  getDoc(colPath: string, id: string): Record<string, unknown> | undefined {
    return this.getMap(colPath).get(id);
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
      collection: (name: string) => makeCol(name),
      normalizeTimestamp: (v: unknown) =>
        typeof v === 'string' ? v : '2026-12-21T00:00:00.000Z',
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

describe('IntelligenceModule (Skill Graph, Growth Score & Recommendations)', () => {
  it('validates Growth Score weights sum to 100% and computes versioned breakdown + confidence', () => {
    const growthService = new GrowthScoreService();
    const cfg = growthService.getConfig();

    const weightSum =
      cfg.weights.problemSolving +
      cfg.weights.skillMastery +
      cfg.weights.difficultyProgression +
      cfg.weights.consistency +
      cfg.weights.contest +
      cfg.weights.assessment +
      cfg.weights.codeQuality;

    expect(weightSum).toBeCloseTo(1, 6);
    expect(cfg.weights).toEqual({
      problemSolving: 0.25,
      skillMastery: 0.2,
      difficultyProgression: 0.15,
      consistency: 0.15,
      contest: 0.1,
      assessment: 0.1,
      codeQuality: 0.05,
    });

    expect(() => {
      growthService.validateConfig({
        ...DEFAULT_GROWTH_SCORE_CONFIG,
        weights: { ...DEFAULT_GROWTH_SCORE_CONFIG.weights, problemSolving: 0.5 },
      });
    }).toThrow(BadRequestException);

    const lowConf = growthService.calculateGrowthScore(
      {
        problemSolving: 80,
        skillMastery: 70,
        difficultyProgression: 60,
        consistency: 50,
        contest: 40,
        assessment: 90,
        codeQuality: 100,
      },
      2,
    );
    expect(lowConf.version).toBe('1.0.0');
    expect(lowConf.confidence).toBe('LOW');
    expect(lowConf.overallScore).toBeCloseTo(68.5, 2);

    expect(growthService.computeConfidenceLabel(3)).toBe('MEDIUM');
    expect(growthService.computeConfidenceLabel(8)).toBe('HIGH');
  });

  it('prevents repeated easy solves from inflating skill mastery past the easy threshold', () => {
    const growthService = new GrowthScoreService();

    const easy5 = growthService.computeSkillMastery({
      distinctEasySolved: 5,
      distinctMediumSolved: 0,
      distinctHardSolved: 0,
      attemptCount: 5,
      solvedCount: 5,
    });
    const easy500 = growthService.computeSkillMastery({
      distinctEasySolved: 500,
      distinctMediumSolved: 0,
      distinctHardSolved: 0,
      attemptCount: 500,
      solvedCount: 500,
    });
    const withMediumAndHard = growthService.computeSkillMastery({
      distinctEasySolved: 5,
      distinctMediumSolved: 4,
      distinctHardSolved: 3,
      attemptCount: 12,
      solvedCount: 12,
    });

    expect(easy5).toBeLessThanOrEqual(55);
    expect(easy500).toBeLessThanOrEqual(55);
    expect(easy500).toBeLessThan(withMediumAndHard);
    expect(withMediumAndHard).toBeGreaterThan(70);
  });

  it('seeds hierarchical Skill Graph and executes rule-based recommendations with mentor overrides', async () => {
    const store = new InMemoryIntelligenceFirestore();
    store.seed('tenants/mit/students', 'stu-1', {
      id: 'stu-1',
      tenantId: 'mit',
      userId: 'stu-1',
      registerNo: '22CS001',
      email: 's1@mit.edu',
      displayName: 'Student 1',
      batchId: 'batch-1',
      sectionId: 'sec-1',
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

    const snapshots: UserSkillSnapshot[] = [
      {
        id: 'dynamic-programming',
        userId: 'stu-1',
        tenantId: 'mit',
        skillId: 'dynamic-programming',
        masteryScore: 25,
        confidence: 'MEDIUM',
        evidenceCount: 5,
        solvedCount: 1,
        attemptCount: 5,
        distinctEasySolved: 1,
        distinctMediumSolved: 0,
        distinctHardSolved: 0,
        solvedProblemIds: ['p1'],
        attemptedProblemIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
        recentVerdicts: { [Verdict.WRONG_ANSWER]: 4, [Verdict.ACCEPTED]: 1 },
        recentFailureCount: 4,
        consecutiveSuccessCount: 0,
        averageCodeQuality: 50,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'arrays-hashing',
        userId: 'stu-1',
        tenantId: 'mit',
        skillId: 'arrays-hashing',
        masteryScore: 52,
        confidence: 'HIGH',
        evidenceCount: 8,
        solvedCount: 8,
        attemptCount: 8,
        distinctEasySolved: 8,
        distinctMediumSolved: 0,
        distinctHardSolved: 0,
        solvedProblemIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'],
        attemptedProblemIds: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'],
        recentVerdicts: { [Verdict.ACCEPTED]: 8 },
        recentFailureCount: 0,
        consecutiveSuccessCount: 4,
        averageCodeQuality: 95,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'sql-joins',
        userId: 'stu-1',
        tenantId: 'mit',
        skillId: 'sql-joins',
        masteryScore: 20,
        confidence: 'LOW',
        evidenceCount: 1,
        solvedCount: 1,
        attemptCount: 1,
        distinctEasySolved: 1,
        distinctMediumSolved: 0,
        distinctHardSolved: 0,
        solvedProblemIds: ['sq1'],
        attemptedProblemIds: ['sq1'],
        recentVerdicts: { [Verdict.ACCEPTED]: 1 },
        recentFailureCount: 0,
        consecutiveSuccessCount: 1,
        averageCodeQuality: 100,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    for (const s of snapshots) {
      store.seed('users/stu-1/skillSnapshots', s.skillId, s as unknown as Record<string, unknown>);
    }

    const fsService = store.asFirestoreService();
    const academicsRepo = new AcademicsRepository(fsService);
    const auditRecord = vi.fn().mockResolvedValue({ id: 'aud-1' });
    const auditService = {
      record: auditRecord,
      recordEmergencyAccess: vi.fn(),
    } as unknown as AuditLogService;
    const academicsService = {
      assertMentorCanAccessStudent: vi.fn().mockResolvedValue(undefined),
    } as unknown as AcademicsService;

    const growthScoreService = new GrowthScoreService();
    const recommendationService = new RecommendationService(
      fsService,
      academicsRepo,
      auditService,
    );
    const service = new IntelligenceService(
      fsService,
      academicsService,
      auditService,
      growthScoreService,
      recommendationService,
    );

    const seeded = await service.seedSkillGraph('mit', 'cadmin-1', Role.COLLEGE_ADMIN);
    expect(seeded.seededCount).toBe(SEED_SKILL_GRAPH.length);
    const graph = await service.getSkillGraph();
    expect(graph.some((n) => n.id === 'programming' && n.parentId === null)).toBe(true);
    expect(
      graph.find((n) => n.id === 'dynamic-programming')?.prerequisiteIds,
    ).toContain('recursion-backtracking');

    // Trigger all 4 rules (including >14d inactivity re-entry)
    const initialRecs = recommendationService.generateRecommendations({
      snapshots,
      lastActiveAt: '2026-11-01T00:00:00.000Z',
      now: new Date('2026-12-21T00:00:00.000Z'),
    });

    expect(initialRecs.map((r) => r.ruleType)).toEqual(
      expect.arrayContaining([
        'INACTIVITY_REENTRY',
        'PREREQUISITE_REINFORCEMENT',
        'DIFFICULTY_STEP_UP',
        'DIAGNOSTIC_LOW_EVIDENCE',
      ]),
    );
    const stepUp = initialRecs.find((r) => r.skillId === 'arrays-hashing');
    expect(stepUp?.suggestedDifficulty).toBe(DifficultyLevel.MEDIUM);
    const prereqRec = initialRecs.find(
      (r) =>
        r.ruleType === 'PREREQUISITE_REINFORCEMENT' &&
        r.skillId === 'dynamic-programming',
    );
    expect(prereqRec?.recommendedSkillId).toBe('recursion-backtracking');

    // Unassigned mentor cannot override
    await expect(
      service.overrideStudentRecommendation(
        'mit',
        'stu-1',
        'arrays-hashing',
        'other-mentor',
        Role.MENTOR,
        { action: 'PIN', reason: 'Focus on arrays before DP' },
      ),
    ).rejects.toThrow(ForbiddenException);

    // Assigned mentor pins arrays-hashing & dismisses sql-joins
    await service.overrideStudentRecommendation(
      'mit',
      'stu-1',
      'arrays-hashing',
      'mentor-1',
      Role.MENTOR,
      { action: 'PIN', reason: 'High priority before midterms' },
    );
    await service.overrideStudentRecommendation(
      'mit',
      'stu-1',
      'sql-joins',
      'mentor-1',
      Role.MENTOR,
      { action: 'DISMISS', reason: 'Deferred to next semester' },
    );
    await service.overrideStudentRecommendation(
      'mit',
      'stu-1',
      'dynamic-programming',
      'mentor-1',
      Role.MENTOR,
      {
        action: 'OVERRIDE',
        reason: 'Practice recursion trees directly first',
        targetSkillId: 'trees-graphs',
        customTitle: 'Guided Recursion to Trees',
      },
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECOMMENDATION_PINNED' }),
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'RECOMMENDATION_OVERRIDDEN' }),
    );

    const updatedRecs = await service.getStudentRecommendations(
      'mit',
      'stu-1',
      'stu-1',
      Role.STUDENT,
    );
    expect(updatedRecs[0]?.skillId).toBe('arrays-hashing');
    expect(updatedRecs[0]?.status).toBe('PINNED');
    expect(updatedRecs.some((r) => r.skillId === 'sql-joins')).toBe(false);
    const overriddenRec = updatedRecs.find(
      (r) => r.skillId === 'dynamic-programming' && r.status === 'OVERRIDDEN',
    );
    expect(overriddenRec?.recommendedSkillId).toBe('trees-graphs');
    expect(overriddenRec?.title).toBe('Guided Recursion to Trees');

    // Persisted mentor intervention history + idempotency + cross-tenant isolation
    store.seed('tenants', 'stanford', { id: 'stanford', status: 'ACTIVE' });
    store.seed('tenants/stanford/students', 'stu-stanford', {
      id: 'stu-stanford',
      tenantId: 'stanford',
      userId: 'stu-stanford',
      registerNo: 'ST01',
      email: 's@stanford.edu',
      displayName: 'Stanford Student',
      status: AccountStatus.ACTIVE,
    });

    await expect(
      service.overrideStudentRecommendation(
        'mit',
        'stu-stanford',
        'arrays-hashing',
        'cadmin-1',
        Role.COLLEGE_ADMIN,
        { action: 'PIN', reason: 'Cross-tenant attempt should fail' },
      ),
    ).rejects.toThrow();

    const firstIdem = await service.overrideStudentRecommendation(
      'mit',
      'stu-1',
      'dynamic-programming',
      'mentor-1',
      Role.MENTOR,
      {
        action: 'PIN',
        reason: 'Repeat drill with target mastery',
        practiceSetTitle: 'DP Mastery Pack',
        targetMastery: 82,
      },
      undefined,
      'idem-mentor-1',
    );
    const replayIdem = await service.overrideStudentRecommendation(
      'mit',
      'stu-1',
      'dynamic-programming',
      'mentor-1',
      Role.MENTOR,
      {
        action: 'PIN',
        reason: 'Repeat drill with target mastery',
        practiceSetTitle: 'DP Mastery Pack',
        targetMastery: 82,
      },
      undefined,
      'idem-mentor-1',
    );
    expect(replayIdem.interventionId).toBe(firstIdem.interventionId);

    // Same idempotency key with different payload rejects with 409 Conflict
    await expect(
      service.overrideStudentRecommendation(
        'mit',
        'stu-1',
        'dynamic-programming',
        'mentor-1',
        Role.MENTOR,
        {
          action: 'PIN',
          reason: 'Modified guidance note',
          practiceSetTitle: 'DP Mastery Pack',
          targetMastery: 90,
        },
        undefined,
        'idem-mentor-1',
      ),
    ).rejects.toThrow();

    // Update live skill snapshot mastery and verify listStudentInterventions reflects live afterMastery
    store.seed('users/stu-1/skillSnapshots', 'dynamic-programming', {
      ...(snapshots[0] ?? {}),
      masteryScore: 68,
    });

    const persisted = await service.listStudentInterventions(
      'mit',
      'stu-1',
      'mentor-1',
      Role.MENTOR,
    );
    const dpIntervention = persisted.find(
      (item) => item.id === firstIdem.interventionId,
    );
    expect(dpIntervention).toBeDefined();
    expect(dpIntervention?.practiceSetTitle).toBe('DP Mastery Pack');
    expect(dpIntervention?.targetMastery).toBe(82);
    expect(dpIntervention?.beforeMastery).toBe(25);
    expect(dpIntervention?.afterMastery).toBe(68);
  });
});
