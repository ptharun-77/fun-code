import {
  type CollegePerformanceIndex,
  type CollegePerformanceIndexWeights,
  DifficultyLevel,
  type GrowthScoreBreakdown,
  type GrowthScoreConfig,
  type HeatmapCell,
  type PlatformAnalyticsOverviewSnapshot,
  type PlatformTopCollegeEntry,
  type SkillConfidenceLabel,
  type SkillGapEntry,
  type Student360Snapshot,
  type StudentHealthState,
  type TenantAnalyticsOverviewSnapshot,
  TenantStatus,
  type UserSkillSnapshot,
  Verdict,
} from '@fun-code/contracts';
import { growthEventJobSchema } from '@fun-code/validation';
import * as admin from 'firebase-admin';
import { createHash } from 'node:crypto';

export const DEFAULT_CPI_MIN_SAMPLE_SIZE = 5;

export const CPI_WEIGHTS: CollegePerformanceIndexWeights = {
  avgSkill: 0.3,
  growth: 0.2,
  courseCompletion: 0.15,
  contest: 0.1,
  assessment: 0.1,
  participation: 0.1,
  consistency: 0.05,
};

export const WORKER_GROWTH_CONFIG: GrowthScoreConfig = {
  version: '1.0.0',
  weights: {
    problemSolving: 0.25,
    skillMastery: 0.2,
    difficultyProgression: 0.15,
    consistency: 0.15,
    contest: 0.1,
    assessment: 0.1,
    codeQuality: 0.05,
  },
  easyOnlyMasteryCap: 55,
  mediumUnlockedMasteryCap: 80,
  confidenceThresholds: {
    mediumMin: 3,
    highMin: 8,
  },
};

export interface AnalyticsEventProcessResult {
  dedupId: string;
  tenantId: string;
  userId: string;
  updatedSkillIds: string[];
  growthScore: number;
  confidence: SkillConfidenceLabel;
  healthState: StudentHealthState;
  cpiScore: number | null;
  cpiEligible: boolean;
  deduplicated: boolean;
}

export interface ProcessAnalyticsEventDeps {
  db: admin.firestore.Firestore;
  minCpiSampleSize?: number;
  now?: () => Date;
}

function clamp(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeConfidenceLabel(evidenceCount: number): SkillConfidenceLabel {
  if (evidenceCount >= WORKER_GROWTH_CONFIG.confidenceThresholds.highMin) {
    return 'HIGH';
  }
  if (evidenceCount >= WORKER_GROWTH_CONFIG.confidenceThresholds.mediumMin) {
    return 'MEDIUM';
  }
  return 'LOW';
}

export function computeSkillMasteryScore(params: {
  distinctEasySolved: number;
  distinctMediumSolved: number;
  distinctHardSolved: number;
  attemptCount: number;
  solvedCount: number;
}): number {
  const easy = Math.max(0, params.distinctEasySolved);
  const medium = Math.max(0, params.distinctMediumSolved);
  const hard = Math.max(0, params.distinctHardSolved);

  if (easy === 0 && medium === 0 && hard === 0) {
    return 0;
  }

  const easyCap = WORKER_GROWTH_CONFIG.easyOnlyMasteryCap;
  const medCap = WORKER_GROWTH_CONFIG.mediumUnlockedMasteryCap;

  const easyTerm = easyCap * (1 - Math.exp(-easy / 4));
  const mediumTerm = (medCap - easyCap) * (1 - Math.exp(-medium / 3));
  const hardTerm = (100 - medCap) * (1 - Math.exp(-hard / 2));

  let tierCap = 100;
  if (medium === 0 && hard === 0) {
    tierCap = easyCap;
  } else if (hard === 0) {
    tierCap = medCap;
  }

  const passRatio =
    params.attemptCount > 0
      ? clamp(params.solvedCount / params.attemptCount, 0, 1)
      : 1;
  const qualityMultiplier = 0.75 + 0.25 * passRatio;

  return round2(clamp((easyTerm + mediumTerm + hardTerm) * qualityMultiplier, 0, tierCap));
}

export function classifyStudentHealth(params: {
  growthScore: number;
  recentFailureCount: number;
  streakDays: number;
  confidence: SkillConfidenceLabel;
  lastActiveAt?: string;
  now: Date;
}): { state: StudentHealthState; reasons: string[] } {
  const reasons: string[] = [];
  let inactiveDays = 0;

  if (params.lastActiveAt) {
    const parsedMs = Date.parse(params.lastActiveAt);
    if (!Number.isNaN(parsedMs)) {
      inactiveDays = Math.max(
        0,
        Math.floor((params.now.getTime() - parsedMs) / (24 * 60 * 60 * 1000)),
      );
    }
  }

  if (inactiveDays >= 14) {
    reasons.push(`Inactive for ${inactiveDays} days`);
  }
  if (params.recentFailureCount >= 5) {
    reasons.push(`${params.recentFailureCount} recent consecutive failures`);
  }
  if (params.growthScore < 40 && params.confidence !== 'LOW') {
    reasons.push(`Growth score critically low (${params.growthScore})`);
  }

  if (
    inactiveDays >= 14 ||
    params.recentFailureCount >= 5 ||
    (params.growthScore < 40 && params.confidence !== 'LOW')
  ) {
    return { state: 'CRITICAL', reasons };
  }

  if (inactiveDays >= 7) {
    reasons.push(`No practice activity in ${inactiveDays} days`);
  }
  if (params.recentFailureCount >= 3) {
    reasons.push(`${params.recentFailureCount} recent failures requiring review`);
  }
  if (params.growthScore < 65 && params.confidence !== 'LOW') {
    reasons.push(`Growth score below healthy target (${params.growthScore})`);
  }
  if (params.confidence === 'LOW') {
    reasons.push('Low practice evidence; diagnostic calibration recommended');
  }

  if (reasons.length > 0) {
    return { state: 'ATTENTION', reasons };
  }

  return {
    state: 'HEALTHY',
    reasons: [
      `Consistent progress with ${params.streakDays}-day streak`,
      `Growth score ${params.growthScore} (${params.confidence} confidence)`,
    ],
  };
}

export function computeCollegePerformanceIndex(params: {
  avgSkill: number;
  growth: number;
  courseCompletion: number;
  contest: number;
  assessment: number;
  participation: number;
  consistency: number;
  actualSampleSize: number;
  minimumSampleSize?: number;
}): CollegePerformanceIndex {
  const minSample = params.minimumSampleSize ?? DEFAULT_CPI_MIN_SAMPLE_SIZE;
  const components = {
    avgSkill: round2(clamp(params.avgSkill)),
    growth: round2(clamp(params.growth)),
    courseCompletion: round2(clamp(params.courseCompletion)),
    contest: round2(clamp(params.contest)),
    assessment: round2(clamp(params.assessment)),
    participation: round2(clamp(params.participation)),
    consistency: round2(clamp(params.consistency)),
  };

  if (params.actualSampleSize < minSample) {
    return {
      version: '1.0.0',
      normalizedScore: null,
      eligible: false,
      minimumSampleSize: minSample,
      actualSampleSize: params.actualSampleSize,
      reason: `Insufficient cohort sample size (${params.actualSampleSize} < ${minSample})`,
      components,
      weights: { ...CPI_WEIGHTS },
    };
  }

  const score =
    components.avgSkill * CPI_WEIGHTS.avgSkill +
    components.growth * CPI_WEIGHTS.growth +
    components.courseCompletion * CPI_WEIGHTS.courseCompletion +
    components.contest * CPI_WEIGHTS.contest +
    components.assessment * CPI_WEIGHTS.assessment +
    components.participation * CPI_WEIGHTS.participation +
    components.consistency * CPI_WEIGHTS.consistency;

  return {
    version: '1.0.0',
    normalizedScore: round2(clamp(score)),
    eligible: true,
    minimumSampleSize: minSample,
    actualSampleSize: params.actualSampleSize,
    components,
    weights: { ...CPI_WEIGHTS },
  };
}

function updateHeatmapDelta(
  map: Record<string, Record<string, HeatmapCell>>,
  bucketKey: string | undefined,
  skillId: string,
  prevMastery: number | undefined,
  nextMastery: number,
): void {
  if (!bucketKey) {
    return;
  }
  const bucket = (map[bucketKey] ??= {});
  const cell = bucket[skillId] ?? { avgMastery: 0, learnerCount: 0, masterySum: 0 };
  const hadPrev = prevMastery !== undefined;
  const nextCount = hadPrev ? cell.learnerCount : cell.learnerCount + 1;
  const nextSum = round2(
    Math.max(0, cell.masterySum - (prevMastery ?? 0) + nextMastery),
  );
  bucket[skillId] = {
    learnerCount: nextCount,
    masterySum: nextSum,
    avgMastery: nextCount > 0 ? round2(nextSum / nextCount) : 0,
  };
}

function buildGrowthBreakdown(params: {
  skillMasteryMap: Record<string, number>;
  solvedByDifficulty: Record<DifficultyLevel, number>;
  evidenceCount: number;
  streakDays: number;
  contestScore: number;
  assessmentScore: number;
  codeQuality: number;
}): GrowthScoreBreakdown {
  const skillValues = Object.values(params.skillMasteryMap);
  const avgMastery =
    skillValues.length > 0
      ? skillValues.reduce((sum, val) => sum + val, 0) / skillValues.length
      : 0;

  const totalSolved =
    params.solvedByDifficulty[DifficultyLevel.EASY] +
    params.solvedByDifficulty[DifficultyLevel.MEDIUM] +
    params.solvedByDifficulty[DifficultyLevel.HARD];

  const problemSolving = round2(clamp(100 * (1 - Math.exp(-totalSolved / 12))));
  const skillMastery = round2(clamp(avgMastery));
  const difficultyProgression = round2(
    clamp(
      params.solvedByDifficulty[DifficultyLevel.MEDIUM] * 12 +
        params.solvedByDifficulty[DifficultyLevel.HARD] * 25 +
        Math.min(params.solvedByDifficulty[DifficultyLevel.EASY] * 2, 15),
    ),
  );
  const consistency = round2(clamp(100 * (1 - Math.exp(-params.streakDays / 7))));
  const contest = round2(clamp(params.contestScore));
  const assessment = round2(clamp(params.assessmentScore));
  const codeQuality = round2(clamp(params.codeQuality));

  const w = WORKER_GROWTH_CONFIG.weights;
  const overallScore = round2(
    clamp(
      problemSolving * w.problemSolving +
        skillMastery * w.skillMastery +
        difficultyProgression * w.difficultyProgression +
        consistency * w.consistency +
        contest * w.contest +
        assessment * w.assessment +
        codeQuality * w.codeQuality,
    ),
  );

  return {
    version: WORKER_GROWTH_CONFIG.version,
    overallScore,
    confidence: computeConfidenceLabel(params.evidenceCount),
    evidenceCount: params.evidenceCount,
    components: {
      problemSolving,
      skillMastery,
      difficultyProgression,
      consistency,
      contest,
      assessment,
      codeQuality,
    },
    weights: { ...w },
  };
}

function asDifficultyLevel(raw: unknown): DifficultyLevel {
  if (raw === DifficultyLevel.MEDIUM || raw === DifficultyLevel.HARD) {
    return raw;
  }
  return DifficultyLevel.EASY;
}

/**
 * Consumes `growthEvents` and `submission.completed` jobs to incrementally update:
 * - `users/{uid}/skillSnapshots/{skillId}`
 * - `tenants/{tenantId}/studentSnapshots/{uid}`
 * - `tenants/{tenantId}/analyticsSnapshots/overview`
 * - `platformAnalytics/overview`
 */
export async function processGrowthOrSubmissionEvent(
  rawPayload: unknown,
  deps: ProcessAnalyticsEventDeps,
): Promise<AnalyticsEventProcessResult> {
  const payload = growthEventJobSchema.parse(rawPayload);
  const now = (deps.now ?? (() => new Date()))();
  const dedupId = createHash('sha256')
    .update(`${payload.tenantId}:${payload.idempotencyKey}`)
    .digest('hex');

  const tenantRef = deps.db.collection('tenants').doc(payload.tenantId);
  const dedupRef = deps.db.collection('analyticsProcessedEvents').doc(dedupId);
  const userRef = deps.db.collection('users').doc(payload.userId);
  const studentSnapshotRef = tenantRef
    .collection('studentSnapshots')
    .doc(payload.userId);
  const tenantOverviewRef = tenantRef
    .collection('analyticsSnapshots')
    .doc('overview');
  const platformOverviewRef = deps.db
    .collection('platformAnalytics')
    .doc('overview');

  // O(1) point reads before transaction to resolve optional problem/student metadata
  const [problemSnap, studentDocSnap, membershipSnap, userSnap] =
    await Promise.all([
      payload.skillIds && payload.difficulty
        ? Promise.resolve(null)
        : deps.db.collection('problems').doc(payload.problemId).get(),
      payload.departmentId && payload.batchId
        ? Promise.resolve(null)
        : tenantRef.collection('students').doc(payload.userId).get(),
      payload.departmentId && payload.batchId
        ? Promise.resolve(null)
        : tenantRef.collection('memberships').doc(payload.userId).get(),
      userRef.get(),
    ]);

  const problemData = (problemSnap?.data() ?? {}) as Record<string, unknown>;
  const resolvedDifficulty =
    payload.difficulty ?? asDifficultyLevel(problemData['difficulty']);

  const problemSkillsRaw = Array.isArray(problemData['skills'])
    ? problemData['skills'].filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : Array.isArray(problemData['tags'])
      ? problemData['tags'].filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];
  const targetSkillIds = Array.from(
    new Set(
      payload.skillIds && payload.skillIds.length > 0
        ? payload.skillIds
        : problemSkillsRaw.length > 0
          ? problemSkillsRaw
          : ['arrays-hashing'],
    ),
  );

  const studentDocData = (studentDocSnap?.data() ?? {}) as Record<string, unknown>;
  const membershipData = (membershipSnap?.data() ?? {}) as Record<string, unknown>;
  const userData = (userSnap.data() ?? {}) as Record<string, unknown>;

  const resolvedDepartmentId =
    payload.departmentId ??
    (typeof studentDocData['departmentId'] === 'string'
      ? studentDocData['departmentId']
      : typeof membershipData['department'] === 'string'
        ? membershipData['department']
        : undefined);
  const resolvedBatchId =
    payload.batchId ??
    (typeof studentDocData['batchId'] === 'string'
      ? studentDocData['batchId']
      : typeof membershipData['batch'] === 'string'
        ? membershipData['batch']
        : undefined);
  const resolvedSectionId =
    payload.sectionId ??
    (typeof studentDocData['sectionId'] === 'string'
      ? studentDocData['sectionId']
      : typeof membershipData['section'] === 'string'
        ? membershipData['section']
        : undefined);
  const resolvedDisplayName =
    typeof studentDocData['displayName'] === 'string'
      ? studentDocData['displayName']
      : typeof userData['displayName'] === 'string'
        ? userData['displayName']
        : undefined;

  const serverTs = admin.firestore.FieldValue.serverTimestamp();
  const minSampleSize = deps.minCpiSampleSize ?? DEFAULT_CPI_MIN_SAMPLE_SIZE;

  return deps.db.runTransaction<AnalyticsEventProcessResult>(async (tx) => {
    const [
      tenantSnap,
      dedupSnap,
      prevStudentSnapDoc,
      prevTenantOverviewDoc,
      prevPlatformOverviewDoc,
      ...skillSnapDocs
    ] = await Promise.all([
      tx.get(tenantRef),
      tx.get(dedupRef),
      tx.get(studentSnapshotRef),
      tx.get(tenantOverviewRef),
      tx.get(platformOverviewRef),
      ...targetSkillIds.map((skillId) =>
        tx.get(userRef.collection('skillSnapshots').doc(skillId)),
      ),
    ]);

    if (!tenantSnap.exists) {
      throw new Error(`Tenant "${payload.tenantId}" does not exist`);
    }

    const tenantData = (tenantSnap.data() ?? {}) as Record<string, unknown>;
    const rawStatus = tenantData['status'];
    const activeStatus: string = TenantStatus.ACTIVE;
    const tenantStatus =
      typeof rawStatus === 'string' ? rawStatus : activeStatus;
    if (tenantStatus !== activeStatus) {
      throw new Error(
        `Tenant "${payload.tenantId}" is not active (status: ${tenantStatus})`,
      );
    }

    if (dedupSnap.exists) {
      const existing = (dedupSnap.data() ?? {}) as Record<string, unknown>;
      return {
        dedupId,
        tenantId: payload.tenantId,
        userId: payload.userId,
        updatedSkillIds: Array.isArray(existing['updatedSkillIds'])
          ? (existing['updatedSkillIds'] as string[])
          : targetSkillIds,
        growthScore: Number(existing['growthScore'] ?? 0),
        confidence:
          (existing['confidence'] as SkillConfidenceLabel | undefined) ?? 'LOW',
        healthState:
          (existing['healthState'] as StudentHealthState | undefined) ??
          'HEALTHY',
        cpiScore:
          typeof existing['cpiScore'] === 'number' ? existing['cpiScore'] : null,
        cpiEligible: Boolean(existing['cpiEligible']),
        deduplicated: true,
      };
    }

    const prevStudent: Partial<Student360Snapshot> | null = prevStudentSnapDoc.exists
      ? (prevStudentSnapDoc.data() as Partial<Student360Snapshot>)
      : null;

    const skillMasteryMap: Record<string, number> = {
      ...(prevStudent?.skillMasteryMap ?? {}),
    };
    const solvedByDifficulty: Record<DifficultyLevel, number> = {
      [DifficultyLevel.EASY]:
        prevStudent?.solvedByDifficulty?.[DifficultyLevel.EASY] ?? 0,
      [DifficultyLevel.MEDIUM]:
        prevStudent?.solvedByDifficulty?.[DifficultyLevel.MEDIUM] ?? 0,
      [DifficultyLevel.HARD]:
        prevStudent?.solvedByDifficulty?.[DifficultyLevel.HARD] ?? 0,
    };

    const isAccepted = payload.verdict === Verdict.ACCEPTED;
    const derivedQuality =
      payload.codeQualityScore ??
      (payload.totalCount > 0
        ? clamp((payload.passedCount / payload.totalCount) * 100)
        : clamp(payload.score));

    const updatedSkillDocs: UserSkillSnapshot[] = [];
    let newlySolvedForStudentDifficulty = false;
    let maxRecentFailureCount = 0;

    for (let i = 0; i < targetSkillIds.length; i += 1) {
      const skillId = targetSkillIds[i] as string;
      const prevSkillSnap = skillSnapDocs[i];
      const prevSkill: Partial<UserSkillSnapshot> = prevSkillSnap?.exists
        ? (prevSkillSnap.data() as Partial<UserSkillSnapshot>)
        : {};

      const solvedSet = new Set<string>(prevSkill.solvedProblemIds ?? []);
      const attemptedSet = new Set<string>(prevSkill.attemptedProblemIds ?? []);
      const wasAlreadySolved = solvedSet.has(payload.problemId);
      const wasAlreadyAttempted = attemptedSet.has(payload.problemId);

      attemptedSet.add(payload.problemId);

      let distinctEasy = prevSkill.distinctEasySolved ?? 0;
      let distinctMedium = prevSkill.distinctMediumSolved ?? 0;
      let distinctHard = prevSkill.distinctHardSolved ?? 0;

      if (isAccepted && !wasAlreadySolved) {
        solvedSet.add(payload.problemId);
        newlySolvedForStudentDifficulty = true;
        if (resolvedDifficulty === DifficultyLevel.EASY) {
          distinctEasy += 1;
        } else if (resolvedDifficulty === DifficultyLevel.MEDIUM) {
          distinctMedium += 1;
        } else {
          distinctHard += 1;
        }
      }

      const attemptCount = (prevSkill.attemptCount ?? 0) + 1;
      const solvedCount = (prevSkill.solvedCount ?? 0) + (isAccepted ? 1 : 0);
      const recentFailureCount = isAccepted
        ? 0
        : (prevSkill.recentFailureCount ?? 0) + 1;
      const consecutiveSuccessCount = isAccepted
        ? (prevSkill.consecutiveSuccessCount ?? 0) + 1
        : 0;
      const prevAvgQuality = prevSkill.averageCodeQuality ?? derivedQuality;
      const averageCodeQuality = round2(
        ((prevAvgQuality * (attemptCount - 1)) + derivedQuality) / attemptCount,
      );

      const recentVerdicts: Partial<Record<Verdict, number>> = {
        ...(prevSkill.recentVerdicts ?? {}),
        [payload.verdict]:
          (prevSkill.recentVerdicts?.[payload.verdict] ?? 0) + 1,
      };

      const masteryScore = computeSkillMasteryScore({
        distinctEasySolved: distinctEasy,
        distinctMediumSolved: distinctMedium,
        distinctHardSolved: distinctHard,
        attemptCount,
        solvedCount,
      });

      const evidenceCount = Math.max(
        attemptedSet.size,
        (prevSkill.evidenceCount ?? 0) + (wasAlreadyAttempted ? 0 : 1),
      );
      const confidence = computeConfidenceLabel(evidenceCount);

      if (recentFailureCount > maxRecentFailureCount) {
        maxRecentFailureCount = recentFailureCount;
      }

      const nextSkillSnapshot: UserSkillSnapshot = {
        id: skillId,
        userId: payload.userId,
        tenantId: payload.tenantId,
        skillId,
        masteryScore,
        confidence,
        evidenceCount,
        solvedCount,
        attemptCount,
        distinctEasySolved: distinctEasy,
        distinctMediumSolved: distinctMedium,
        distinctHardSolved: distinctHard,
        solvedProblemIds: Array.from(solvedSet),
        attemptedProblemIds: Array.from(attemptedSet),
        recentVerdicts,
        recentFailureCount,
        consecutiveSuccessCount,
        averageCodeQuality,
        lastPracticedAt: payload.completedAt,
        updatedAt: payload.completedAt,
      };

      updatedSkillDocs.push(nextSkillSnapshot);
      skillMasteryMap[skillId] = masteryScore;
    }

    if (newlySolvedForStudentDifficulty) {
      solvedByDifficulty[resolvedDifficulty] += 1;
    }

    const totalSubmissions = (prevStudent?.totalSubmissions ?? 0) + 1;
    const acceptedSubmissions =
      (prevStudent?.acceptedSubmissions ?? 0) + (isAccepted ? 1 : 0);
    const evidenceCount = (prevStudent?.evidenceCount ?? 0) + 1;
    const streakDays =
      payload.consistencyStreakDays ??
      Math.max(1, prevStudent?.streakDays ?? 0);
    const contestScore =
      payload.contestScore ?? prevStudent?.contestScore ?? 0;
    const assessmentScore =
      payload.assessmentScore ?? prevStudent?.assessmentScore ?? 0;
    const courseCompletionRate =
      payload.courseCompletionRate ?? prevStudent?.courseCompletionRate ?? 0;

    const prevQuality =
      prevStudent?.growthBreakdown?.components.codeQuality ?? derivedQuality;
    const avgStudentCodeQuality = round2(
      ((prevQuality * (totalSubmissions - 1)) + derivedQuality) / totalSubmissions,
    );

    const growthBreakdown = buildGrowthBreakdown({
      skillMasteryMap,
      solvedByDifficulty,
      evidenceCount,
      streakDays,
      contestScore,
      assessmentScore,
      codeQuality: avgStudentCodeQuality,
    });

    const health = classifyStudentHealth({
      growthScore: growthBreakdown.overallScore,
      recentFailureCount: maxRecentFailureCount,
      streakDays,
      confidence: growthBreakdown.confidence,
      lastActiveAt: payload.completedAt,
      now,
    });

    const studentVerdicts: Partial<Record<Verdict, number>> = {
      ...(prevStudent?.recentVerdicts ?? {}),
      [payload.verdict]: (prevStudent?.recentVerdicts?.[payload.verdict] ?? 0) + 1,
    };

    const nextStudentSnapshot: Student360Snapshot = {
      id: payload.userId,
      tenantId: payload.tenantId,
      userId: payload.userId,
      ...(resolvedDisplayName ? { displayName: resolvedDisplayName } : {}),
      ...(resolvedDepartmentId ? { departmentId: resolvedDepartmentId } : {}),
      ...(resolvedBatchId ? { batchId: resolvedBatchId } : {}),
      ...(resolvedSectionId ? { sectionId: resolvedSectionId } : {}),
      growthScore: growthBreakdown.overallScore,
      growthBreakdown,
      confidence: growthBreakdown.confidence,
      evidenceCount,
      healthState: health.state,
      healthReasons: health.reasons,
      skillMasteryMap,
      solvedByDifficulty,
      totalSubmissions,
      acceptedSubmissions,
      streakDays,
      contestScore,
      assessmentScore,
      courseCompletionRate,
      recentVerdicts: studentVerdicts,
      lastActiveAt: payload.completedAt,
      updatedAt: payload.completedAt,
    };

    // Incremental update of tenant analytics overview (no full collection scans)
    const prevOverview = prevTenantOverviewDoc.exists
      ? (prevTenantOverviewDoc.data() as Partial<TenantAnalyticsOverviewSnapshot> & {
          _sums?: {
            avgSkillSum: number;
            growthSum: number;
            courseCompletionSum: number;
            contestSum: number;
            assessmentSum: number;
            consistencySum: number;
          };
        })
      : {};

    const isNewActiveStudent = !prevStudent;
    const totalStudents = Math.max(
      (prevOverview.totalStudents ?? 0) + (isNewActiveStudent ? 1 : 0),
      1,
    );
    const activeStudents =
      (prevOverview.activeStudents ?? 0) + (isNewActiveStudent ? 1 : 0);

    const prevSkillMap = prevStudent?.skillMasteryMap ?? {};
    const prevSkillValues = Object.values(prevSkillMap);
    const prevStudentAvgSkill =
      prevSkillValues.length > 0
        ? prevSkillValues.reduce((s, v) => s + v, 0) / prevSkillValues.length
        : 0;
    const newSkillValues = Object.values(skillMasteryMap);
    const nextStudentAvgSkill =
      newSkillValues.length > 0
        ? newSkillValues.reduce((s, v) => s + v, 0) / newSkillValues.length
        : 0;

    const prevSums = prevOverview._sums ?? {
      avgSkillSum: 0,
      growthSum: 0,
      courseCompletionSum: 0,
      contestSum: 0,
      assessmentSum: 0,
      consistencySum: 0,
    };

    const nextSums = {
      avgSkillSum: round2(
        Math.max(
          0,
          prevSums.avgSkillSum -
            (prevStudent ? prevStudentAvgSkill : 0) +
            nextStudentAvgSkill,
        ),
      ),
      growthSum: round2(
        Math.max(
          0,
          prevSums.growthSum -
            (prevStudent?.growthScore ?? 0) +
            growthBreakdown.overallScore,
        ),
      ),
      courseCompletionSum: round2(
        Math.max(
          0,
          prevSums.courseCompletionSum -
            (prevStudent?.courseCompletionRate ?? 0) +
            courseCompletionRate,
        ),
      ),
      contestSum: round2(
        Math.max(
          0,
          prevSums.contestSum - (prevStudent?.contestScore ?? 0) + contestScore,
        ),
      ),
      assessmentSum: round2(
        Math.max(
          0,
          prevSums.assessmentSum -
            (prevStudent?.assessmentScore ?? 0) +
            assessmentScore,
        ),
      ),
      consistencySum: round2(
        Math.max(
          0,
          prevSums.consistencySum -
            (prevStudent?.growthBreakdown?.components.consistency ?? 0) +
            growthBreakdown.components.consistency,
        ),
      ),
    };

    const departmentHeatmaps: Record<string, Record<string, HeatmapCell>> =
      structuredClone(prevOverview.departmentHeatmaps ?? {});
    const batchHeatmaps: Record<string, Record<string, HeatmapCell>> =
      structuredClone(prevOverview.batchHeatmaps ?? {});
    const skillSummaryMap: Record<
      string,
      HeatmapCell & { lowMasteryCount: number }
    > = structuredClone(prevOverview.skillSummaryMap ?? {});

    for (const skillDoc of updatedSkillDocs) {
      const prevM = prevStudent?.skillMasteryMap?.[skillDoc.skillId];
      const nextM = skillDoc.masteryScore;

      updateHeatmapDelta(
        departmentHeatmaps,
        resolvedDepartmentId,
        skillDoc.skillId,
        prevM,
        nextM,
      );
      updateHeatmapDelta(
        batchHeatmaps,
        resolvedBatchId,
        skillDoc.skillId,
        prevM,
        nextM,
      );

      const curSummary = skillSummaryMap[skillDoc.skillId] ?? {
        avgMastery: 0,
        learnerCount: 0,
        masterySum: 0,
        lowMasteryCount: 0,
      };
      const nextLearnerCount =
        prevM !== undefined ? curSummary.learnerCount : curSummary.learnerCount + 1;
      const nextMasterySum = round2(
        Math.max(0, curSummary.masterySum - (prevM ?? 0) + nextM),
      );
      const wasLow = prevM !== undefined && prevM < 50 ? 1 : 0;
      const isLow = nextM < 50 ? 1 : 0;
      skillSummaryMap[skillDoc.skillId] = {
        learnerCount: nextLearnerCount,
        masterySum: nextMasterySum,
        avgMastery:
          nextLearnerCount > 0 ? round2(nextMasterySum / nextLearnerCount) : 0,
        lowMasteryCount: Math.max(0, curSummary.lowMasteryCount - wasLow + isLow),
      };
    }

    const skillGapHeatmap: SkillGapEntry[] = Object.entries(skillSummaryMap)
      .map(([skillId, cell]) => ({
        skillId,
        avgMastery: cell.avgMastery,
        gapScore: round2(100 - cell.avgMastery),
        learnerCount: cell.learnerCount,
        lowMasteryCount: cell.lowMasteryCount,
      }))
      .sort((a, b) => a.avgMastery - b.avgMastery);

    const weakSkills = skillGapHeatmap.slice(0, 5);

    const prevAssign = prevOverview.assignmentCompletion ?? {
      completedCount: 0,
      totalAssignedCount: 0,
      completionRate: 0,
    };
    const completedAssignments =
      prevAssign.completedCount + (payload.assignmentCompletedDelta ?? 0);
    const totalAssigned = Math.max(
      prevAssign.totalAssignedCount,
      completedAssignments,
    );
    const completionRate =
      totalAssigned > 0
        ? round2((completedAssignments / totalAssigned) * 100)
        : 0;

    const cohortSize = Math.max(activeStudents, 1);
    const avgSkill = nextSums.avgSkillSum / cohortSize;
    const avgGrowth = nextSums.growthSum / cohortSize;
    const avgCourseCompletion = nextSums.courseCompletionSum / cohortSize;
    const avgContest = nextSums.contestSum / cohortSize;
    const avgAssessment = nextSums.assessmentSum / cohortSize;
    const avgConsistency = nextSums.consistencySum / cohortSize;
    const participation = (activeStudents / Math.max(totalStudents, activeStudents)) * 100;

    const cpi = computeCollegePerformanceIndex({
      avgSkill,
      growth: avgGrowth,
      courseCompletion: avgCourseCompletion,
      contest: avgContest,
      assessment: avgAssessment,
      participation,
      consistency: avgConsistency,
      actualSampleSize: activeStudents,
      minimumSampleSize: minSampleSize,
    });

    const totalSubProcessed = (prevOverview.totalSubmissionsProcessed ?? 0) + 1;
    const acceptedSubProcessed =
      (prevOverview.acceptedSubmissionsProcessed ?? 0) + (isAccepted ? 1 : 0);
    const tenantName =
      typeof tenantData['name'] === 'string' && tenantData['name'].trim()
        ? tenantData['name']
        : payload.tenantId;

    const nextTenantOverview: TenantAnalyticsOverviewSnapshot & {
      _sums: typeof nextSums;
    } = {
      id: 'overview',
      tenantId: payload.tenantId,
      tenantName,
      totalStudents,
      activeStudents,
      totalSubmissionsProcessed: totalSubProcessed,
      acceptedSubmissionsProcessed: acceptedSubProcessed,
      departmentHeatmaps,
      batchHeatmaps,
      skillSummaryMap,
      skillGapHeatmap,
      weakSkills,
      assignmentCompletion: {
        completedCount: completedAssignments,
        totalAssignedCount: totalAssigned,
        completionRate,
      },
      collegePerformanceIndex: cpi,
      updatedAt: payload.completedAt,
      _sums: nextSums,
    };

    // Incremental update of materialized platform overview (single doc read)
    const prevPlatform = prevPlatformOverviewDoc.exists
      ? (prevPlatformOverviewDoc.data() as Partial<PlatformAnalyticsOverviewSnapshot>)
      : {};
    const tenantSummaries: Record<string, PlatformTopCollegeEntry> = {
      ...(prevPlatform.tenantSummaries ?? {}),
      [payload.tenantId]: {
        tenantId: payload.tenantId,
        tenantName,
        cpiScore: cpi.normalizedScore,
        activeStudents,
        totalStudents,
        avgGrowthScore: round2(avgGrowth),
        passRate:
          totalSubProcessed > 0
            ? round2((acceptedSubProcessed / totalSubProcessed) * 100)
            : 0,
      },
    };

    const allColleges = Object.values(tenantSummaries);
    const topColleges = [...allColleges]
      .sort((a, b) => {
        const aScore = a.cpiScore ?? a.avgGrowthScore;
        const bScore = b.cpiScore ?? b.avgGrowthScore;
        return bScore - aScore;
      })
      .slice(0, 10);

    const totalTenants = allColleges.length;
    const globalTotalStudents = allColleges.reduce((s, c) => s + c.totalStudents, 0);
    const globalActiveStudents = allColleges.reduce((s, c) => s + c.activeStudents, 0);
    const globalAvgGrowth =
      totalTenants > 0
        ? round2(
            allColleges.reduce((s, c) => s + c.avgGrowthScore, 0) / totalTenants,
          )
        : 0;
    const globalAvgPassRate =
      totalTenants > 0
        ? round2(allColleges.reduce((s, c) => s + c.passRate, 0) / totalTenants)
        : 0;
    const totalEventsProcessed =
      (prevPlatform.systemHealth?.totalEventsProcessed ?? 0) + 1;

    const nextPlatformOverview: PlatformAnalyticsOverviewSnapshot = {
      id: 'overview',
      globalKpis: {
        totalTenants,
        activeTenants: totalTenants,
        totalStudents: globalTotalStudents,
        activeStudents: globalActiveStudents,
        totalSubmissionsProcessed:
          (prevPlatform.globalKpis?.totalSubmissionsProcessed ?? 0) + 1,
        avgGrowthScore: globalAvgGrowth,
        avgPassRate: globalAvgPassRate,
      },
      topColleges,
      tenantSummaries,
      systemHealth: {
        status: 'HEALTHY',
        analyticsPipelineStatus: 'ACTIVE',
        lastEventProcessedAt: payload.completedAt,
        totalEventsProcessed,
      },
      updatedAt: payload.completedAt,
    };

    // Perform all transactional writes atomically
    for (const skillDoc of updatedSkillDocs) {
      tx.set(
        userRef.collection('skillSnapshots').doc(skillDoc.skillId),
        {
          ...skillDoc,
          updatedAtServer: serverTs,
        },
        { merge: true },
      );
    }

    tx.set(
      studentSnapshotRef,
      {
        ...nextStudentSnapshot,
        updatedAtServer: serverTs,
      },
      { merge: true },
    );

    tx.set(tenantOverviewRef, {
      ...nextTenantOverview,
      updatedAtServer: serverTs,
    });

    tx.set(platformOverviewRef, {
      ...nextPlatformOverview,
      updatedAtServer: serverTs,
    });

    tx.set(dedupRef, {
      id: dedupId,
      tenantId: payload.tenantId,
      userId: payload.userId,
      idempotencyKey: payload.idempotencyKey,
      updatedSkillIds: targetSkillIds,
      growthScore: growthBreakdown.overallScore,
      confidence: growthBreakdown.confidence,
      healthState: health.state,
      cpiScore: cpi.normalizedScore,
      cpiEligible: cpi.eligible,
      processedAt: now.toISOString(),
      createdAt: serverTs,
    });

    return {
      dedupId,
      tenantId: payload.tenantId,
      userId: payload.userId,
      updatedSkillIds: targetSkillIds,
      growthScore: growthBreakdown.overallScore,
      confidence: growthBreakdown.confidence,
      healthState: health.state,
      cpiScore: cpi.normalizedScore,
      cpiEligible: cpi.eligible,
      deduplicated: false,
    };
  });
}
