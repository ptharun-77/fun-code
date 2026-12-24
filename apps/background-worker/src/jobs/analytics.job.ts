import {
  AccountStatus,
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

/**
 * Maximum number of recent distinct problem IDs retained inline on each
 * `UserSkillSnapshot.solvedProblemIds` and `attemptedProblemIds` array.
 *
 * Strategy & Limitations:
 * - Bounding inline history arrays keeps `users/{uid}/skillSnapshots/{skillId}` well
 *   below Firestore's 1 MiB document size limit regardless of lifetime submission volume.
 * - Permanent per-(skill, problem) attempted/solved deduplication is preserved in
 *   `users/{uid}/skillProblemHistory/{sha256(skillId:problemId)}` (and per-student
 *   difficulty solved state in `tenants/{tenantId}/studentSnapshots/{uid}/problemHistory/{sha256(problemId)}`),
 *   so evicting older IDs from the 50-item recent window NEVER resets counts,
 *   re-unlocks mastery caps, or causes duplicate solves to inflate distinct counts.
 * - Limitation: Full lifetime problem-ID history requires querying the
 *   `skillProblemHistory` subcollection rather than reading the 50-item snapshot preview
 *   array, and adds one transactional `tx.get` + `tx.set` per target skill per event.
 */
export const MAX_RECENT_PROBLEM_HISTORY = 50;

/**
 * Rolling activity window (days) used to classify enrolled students as active on
 * `tenants/{tenantId}/analyticsSnapshots/overview`.
 */
export const ACTIVE_STUDENT_WINDOW_DAYS = 30;
const ACTIVE_STUDENT_WINDOW_MS =
  ACTIVE_STUDENT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const FUTURE_ACTIVITY_SKEW_MS = 5 * 60 * 1000;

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

function appendBoundedUnique(
  existing: readonly string[] | undefined,
  item: string,
  maxItems: number = MAX_RECENT_PROBLEM_HISTORY,
): string[] {
  const next = (existing ?? []).filter((id) => id !== item);
  next.push(item);
  return next.length > maxItems ? next.slice(next.length - maxItems) : next;
}

function isEnrolledStudentRecord(data: Record<string, unknown>): boolean {
  if (data['enrolled'] === false) {
    return false;
  }
  const status = data['status'];
  if (
    status === AccountStatus.DELETED ||
    status === AccountStatus.SUSPENDED ||
    status === 'WITHDRAWN' ||
    status === 'INACTIVE'
  ) {
    return false;
  }
  return true;
}

function isWithinActivityWindow(timestampIso: string, now: Date): boolean {
  const ts = Date.parse(timestampIso);
  if (!Number.isFinite(ts)) {
    return false;
  }
  const nowMs = now.getTime();
  return (
    ts >= nowMs - ACTIVE_STUDENT_WINDOW_MS &&
    ts <= nowMs + FUTURE_ACTIVITY_SKEW_MS
  );
}

/**
 * Consumes `growthEvents` and `submission.completed` jobs to incrementally update:
 * - `users/{uid}/skillSnapshots/{skillId}` (with bounded 50-item recent history arrays
 *   and permanent `skillProblemHistory` deduplication markers)
 * - `tenants/{tenantId}/studentSnapshots/{uid}`
 * - `tenants/{tenantId}/analyticsSnapshots/overview` (authoritative enrollment counts
 *   from `tenants/{tenantId}/students` + distinct 30-day rolling active window)
 * - `platformAnalytics/overview`
 *
 * Global Aggregation Bottleneck & Follow-Up (Pilot Acceptable):
 * - Every processed event currently participates in a Firestore transaction updating the
 *   single global `platformAnalytics/overview` document alongside
 *   `analyticsProcessedEvents/{dedupId}` idempotency markers.
 * - For initial pilot scale this is safe and guarantees duplicate BullMQ deliveries
 *   cannot double-increment global KPIs. However, a single Firestore document sustains
 *   ~1–5 contended writes/sec globally across all tenants.
 * - Follow-up task before multi-tenant scale-out: move `platformAnalytics/overview`
 *   updates off the critical per-submission transaction into distributed sharded
 *   counters (`platformAnalytics/shards/{0..N}`) plus a scheduled rollup worker reading
 *   all tenant `analyticsSnapshots/overview` documents every 1–5 minutes.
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

  // Pre-transaction reads: optional problem metadata + authoritative tenant enrollment roster
  const [problemSnap, enrolledRosterSnap, membershipSnap, userSnap] =
    await Promise.all([
      payload.skillIds && payload.difficulty
        ? Promise.resolve(null)
        : deps.db.collection('problems').doc(payload.problemId).get(),
      tenantRef.collection('students').get(),
      payload.departmentId && payload.batchId
        ? Promise.resolve(null)
        : tenantRef.collection('memberships').doc(payload.userId).get(),
      userRef.get(),
    ]);

  const enrolledStudentIds = new Set<string>();
  let studentDocData: Record<string, unknown> = {};
  for (const doc of enrolledRosterSnap.docs) {
    const data = doc.data() as Record<string, unknown>;
    if (!isEnrolledStudentRecord(data)) {
      continue;
    }
    const canonicalStudentId =
      typeof data['userId'] === 'string' && data['userId'].trim().length > 0
        ? data['userId']
        : doc.id;
    enrolledStudentIds.add(canonicalStudentId);
    if (doc.id === payload.userId || canonicalStudentId === payload.userId) {
      studentDocData = data;
    }
  }
  const isEnrolledActor = enrolledStudentIds.has(payload.userId);
  const authoritativeTotalStudents = enrolledStudentIds.size;

  const problemData = (problemSnap?.data() ?? {}) as Record<string, unknown>;
  const resolvedDifficulty =
    payload.difficulty ?? asDifficultyLevel(problemData['difficulty']);

  const problemSkillsRaw = Array.isArray(problemData['skills'])
    ? problemData['skills'].filter(
        (s): s is string => typeof s === 'string' && s.trim().length > 0,
      )
    : Array.isArray(problemData['tags'])
      ? problemData['tags'].filter(
          (s): s is string => typeof s === 'string' && s.trim().length > 0,
        )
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

  const skillProblemRefs = targetSkillIds.map((skillId) => {
    const hash = createHash('sha256')
      .update(`${skillId}:${payload.problemId}`)
      .digest('hex');
    return userRef.collection('skillProblemHistory').doc(hash);
  });
  const studentProblemHash = createHash('sha256')
    .update(payload.problemId)
    .digest('hex');
  const studentProblemRef = studentSnapshotRef
    .collection('problemHistory')
    .doc(studentProblemHash);

  const membershipData = (membershipSnap?.data() ?? {}) as Record<
    string,
    unknown
  >;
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
    const readDocs = await Promise.all([
      tx.get(tenantRef),
      tx.get(dedupRef),
      tx.get(studentSnapshotRef),
      tx.get(tenantOverviewRef),
      tx.get(platformOverviewRef),
      tx.get(studentProblemRef),
      ...targetSkillIds.map((skillId) =>
        tx.get(userRef.collection('skillSnapshots').doc(skillId)),
      ),
      ...skillProblemRefs.map((ref) => tx.get(ref)),
    ]);

    const [
      tenantSnap,
      dedupSnap,
      prevStudentSnapDoc,
      prevTenantOverviewDoc,
      prevPlatformOverviewDoc,
      prevStudentProblemDoc,
      ...restDocs
    ] = readDocs;

    const skillSnapDocs = restDocs.slice(0, targetSkillIds.length);
    const skillProblemDocs = restDocs.slice(targetSkillIds.length);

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
    const skillProblemUpdates: Array<{
      ref: admin.firestore.DocumentReference;
      data: Record<string, unknown>;
    }> = [];
    let solvedAcrossLegacySkills = false;
    let maxRecentFailureCount = 0;

    for (let i = 0; i < targetSkillIds.length; i += 1) {
      const skillId = targetSkillIds[i] as string;
      const prevSkillSnap = skillSnapDocs[i];
      const prevSkill: Partial<UserSkillSnapshot> = prevSkillSnap?.exists
        ? (prevSkillSnap.data() as Partial<UserSkillSnapshot>)
        : {};
      const prevProblemMarker = skillProblemDocs[i]?.exists
        ? (skillProblemDocs[i]?.data() as Record<string, unknown>)
        : undefined;

      const wasInLegacySolved = (prevSkill.solvedProblemIds ?? []).includes(
        payload.problemId,
      );
      if (wasInLegacySolved) {
        solvedAcrossLegacySkills = true;
      }

      const wasAlreadySolved =
        prevProblemMarker?.['solved'] === true || wasInLegacySolved;
      const wasAlreadyAttempted =
        prevProblemMarker?.['attempted'] === true ||
        (prevSkill.attemptedProblemIds ?? []).includes(payload.problemId);

      const boundedAttemptedIds = appendBoundedUnique(
        prevSkill.attemptedProblemIds,
        payload.problemId,
        MAX_RECENT_PROBLEM_HISTORY,
      );
      const boundedSolvedIds = isAccepted
        ? appendBoundedUnique(
            prevSkill.solvedProblemIds,
            payload.problemId,
            MAX_RECENT_PROBLEM_HISTORY,
          )
        : (prevSkill.solvedProblemIds ?? []).slice(-MAX_RECENT_PROBLEM_HISTORY);

      let distinctEasy = prevSkill.distinctEasySolved ?? 0;
      let distinctMedium = prevSkill.distinctMediumSolved ?? 0;
      let distinctHard = prevSkill.distinctHardSolved ?? 0;

      if (isAccepted && !wasAlreadySolved) {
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
        boundedAttemptedIds.length,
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
        solvedProblemIds: boundedSolvedIds,
        attemptedProblemIds: boundedAttemptedIds,
        recentVerdicts,
        recentFailureCount,
        consecutiveSuccessCount,
        averageCodeQuality,
        lastPracticedAt: payload.completedAt,
        updatedAt: payload.completedAt,
      };

      updatedSkillDocs.push(nextSkillSnapshot);
      skillProblemUpdates.push({
        ref: skillProblemRefs[i] as admin.firestore.DocumentReference,
        data: {
          userId: payload.userId,
          skillId,
          problemId: payload.problemId,
          difficulty: resolvedDifficulty,
          attempted: true,
          solved: wasAlreadySolved || isAccepted,
          updatedAt: payload.completedAt,
        },
      });
      skillMasteryMap[skillId] = masteryScore;
    }

    const prevStudentSolvedData = prevStudentProblemDoc.exists
      ? (prevStudentProblemDoc.data() as Record<string, unknown>)
      : undefined;
    const studentAlreadySolvedProblem =
      prevStudentSolvedData?.['solved'] === true || solvedAcrossLegacySkills;

    if (isAccepted && !studentAlreadySolvedProblem) {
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

    // Incremental update of tenant analytics overview (authoritative enrollment + rolling 30d active window)
    const prevOverview = prevTenantOverviewDoc.exists
      ? (prevTenantOverviewDoc.data() as Partial<TenantAnalyticsOverviewSnapshot> & {
          _sums?: {
            avgSkillSum: number;
            growthSum: number;
            courseCompletionSum: number;
            contestSum: number;
            assessmentSum: number;
            consistencySum: number;
            trackedStudentCount?: number;
          };
          _activeStudentLastSeenAt?: Record<string, string>;
        })
      : {};

    const totalStudents = authoritativeTotalStudents;
    const nextActiveMap: Record<string, string> = {};
    for (const [uid, lastSeenIso] of Object.entries(
      prevOverview._activeStudentLastSeenAt ?? {},
    )) {
      if (
        enrolledStudentIds.has(uid) &&
        typeof lastSeenIso === 'string' &&
        isWithinActivityWindow(lastSeenIso, now)
      ) {
        nextActiveMap[uid] = lastSeenIso;
      }
    }

    if (isEnrolledActor && isWithinActivityWindow(payload.completedAt, now)) {
      const prevTs = nextActiveMap[payload.userId];
      const prevMs = prevTs ? Date.parse(prevTs) : Number.NEGATIVE_INFINITY;
      const curMs = Date.parse(payload.completedAt);
      if (!Number.isFinite(prevMs) || curMs >= prevMs) {
        nextActiveMap[payload.userId] = payload.completedAt;
      }
    }

    const activeStudents = Object.keys(nextActiveMap).length;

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
      trackedStudentCount: 0,
    };

    const nextSums = isEnrolledActor
      ? {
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
              prevSums.contestSum -
                (prevStudent?.contestScore ?? 0) +
                contestScore,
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
          trackedStudentCount:
            (prevSums.trackedStudentCount ?? 0) + (!prevStudent ? 1 : 0),
        }
      : {
          ...prevSums,
          trackedStudentCount: prevSums.trackedStudentCount ?? 0,
        };

    const departmentHeatmaps: Record<string, Record<string, HeatmapCell>> =
      structuredClone(prevOverview.departmentHeatmaps ?? {});
    const batchHeatmaps: Record<string, Record<string, HeatmapCell>> =
      structuredClone(prevOverview.batchHeatmaps ?? {});
    const skillSummaryMap: Record<
      string,
      HeatmapCell & { lowMasteryCount: number }
    > = structuredClone(prevOverview.skillSummaryMap ?? {});

    if (isEnrolledActor) {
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
          prevM !== undefined
            ? curSummary.learnerCount
            : curSummary.learnerCount + 1;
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
          lowMasteryCount: Math.max(
            0,
            curSummary.lowMasteryCount - wasLow + isLow,
          ),
        };
      }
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
      prevAssign.completedCount +
      (isEnrolledActor ? (payload.assignmentCompletedDelta ?? 0) : 0);
    const totalAssigned = Math.max(
      prevAssign.totalAssignedCount,
      completedAssignments,
    );
    const completionRate =
      totalAssigned > 0
        ? round2((completedAssignments / totalAssigned) * 100)
        : 0;

    const cohortSize = Math.max(
      nextSums.trackedStudentCount,
      activeStudents,
    );
    const avgSkill = cohortSize > 0 ? nextSums.avgSkillSum / cohortSize : 0;
    const avgGrowth = cohortSize > 0 ? nextSums.growthSum / cohortSize : 0;
    const avgCourseCompletion =
      cohortSize > 0 ? nextSums.courseCompletionSum / cohortSize : 0;
    const avgContest = cohortSize > 0 ? nextSums.contestSum / cohortSize : 0;
    const avgAssessment =
      cohortSize > 0 ? nextSums.assessmentSum / cohortSize : 0;
    const avgConsistency =
      cohortSize > 0 ? nextSums.consistencySum / cohortSize : 0;
    const participation =
      totalStudents > 0 ? (activeStudents / totalStudents) * 100 : 0;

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

    const totalSubProcessed =
      (prevOverview.totalSubmissionsProcessed ?? 0) + (isEnrolledActor ? 1 : 0);
    const acceptedSubProcessed =
      (prevOverview.acceptedSubmissionsProcessed ?? 0) +
      (isEnrolledActor && isAccepted ? 1 : 0);
    const tenantName =
      typeof tenantData['name'] === 'string' && tenantData['name'].trim()
        ? tenantData['name']
        : payload.tenantId;

    const nextTenantOverview: TenantAnalyticsOverviewSnapshot & {
      _sums: typeof nextSums;
      _activeStudentLastSeenAt: Record<string, string>;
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
      _activeStudentLastSeenAt: nextActiveMap,
    };

    // Incremental update of materialized platform overview (single doc read/write)
    // NOTE (Step 5 — Single-Doc Bottleneck): Updates execute transactionally with
    // `analyticsProcessedEvents/{dedupId}` so retries cannot double-increment counters.
    // Before large multi-tenant scale-out, migrate to sharded counters + periodic rollup.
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
          (prevPlatform.globalKpis?.totalSubmissionsProcessed ?? 0) +
          (isEnrolledActor ? 1 : 0),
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

    for (const problemUpdate of skillProblemUpdates) {
      tx.set(
        problemUpdate.ref,
        {
          ...problemUpdate.data,
          updatedAtServer: serverTs,
        },
        { merge: true },
      );
    }

    tx.set(
      studentProblemRef,
      {
        userId: payload.userId,
        tenantId: payload.tenantId,
        problemId: payload.problemId,
        difficulty: resolvedDifficulty,
        solved: studentAlreadySolvedProblem || isAccepted,
        updatedAt: payload.completedAt,
        updatedAtServer: serverTs,
      },
      { merge: true },
    );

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

export interface RefreshActiveStudentWindowsResult {
  tenantsChecked: number;
  tenantsUpdated: number;
  expiredStudentsRemoved: number;
  platformUpdated: boolean;
}

/**
 * Scheduled maintenance task that re-evaluates the 30-day rolling active-student
 * window across all active tenants so stale activity expires even when no new
 * growth events arrive, while preserving authoritative `tenants/{tenantId}/students`
 * enrollment counts and synchronizing `platformAnalytics/overview`.
 */
export async function refreshActiveStudentWindows(deps: {
  db: admin.firestore.Firestore;
  minCpiSampleSize?: number;
  now?: () => Date;
}): Promise<RefreshActiveStudentWindowsResult> {
  const now = (deps.now ?? (() => new Date()))();
  const minSampleSize = deps.minCpiSampleSize ?? DEFAULT_CPI_MIN_SAMPLE_SIZE;
  const serverTs = admin.firestore.FieldValue.serverTimestamp();

  const tenantsSnap = await deps.db.collection('tenants').get();
  let tenantsChecked = 0;
  let tenantsUpdated = 0;
  let expiredStudentsRemoved = 0;
  let platformUpdated = false;

  for (const tenantDoc of tenantsSnap.docs) {
    const tenantData = tenantDoc.data() as Record<string, unknown>;
    const rawStatus = tenantData['status'];
    const tenantStatus =
      typeof rawStatus === 'string' ? rawStatus : TenantStatus.ACTIVE;
    if (tenantStatus !== (TenantStatus.ACTIVE as string)) {
      continue;
    }

    tenantsChecked += 1;
    const tenantId = tenantDoc.id;
    const tenantRef = deps.db.collection('tenants').doc(tenantId);
    const enrolledRosterSnap = await tenantRef.collection('students').get();

    const enrolledStudentIds = new Set<string>();
    for (const doc of enrolledRosterSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      if (!isEnrolledStudentRecord(data)) {
        continue;
      }
      const canonicalStudentId =
        typeof data['userId'] === 'string' && data['userId'].trim().length > 0
          ? data['userId']
          : doc.id;
      enrolledStudentIds.add(canonicalStudentId);
    }

    const tenantOverviewRef = tenantRef
      .collection('analyticsSnapshots')
      .doc('overview');
    const platformOverviewRef = deps.db
      .collection('platformAnalytics')
      .doc('overview');

    const txResult = await deps.db.runTransaction<{
      updated: boolean;
      removedCount: number;
      platformTouched: boolean;
    }>(async (tx) => {
      const [overviewSnap, platformSnap] = await Promise.all([
        tx.get(tenantOverviewRef),
        tx.get(platformOverviewRef),
      ]);

      if (!overviewSnap.exists) {
        return { updated: false, removedCount: 0, platformTouched: false };
      }

      const prevOverview =
        overviewSnap.data() as Partial<TenantAnalyticsOverviewSnapshot> & {
          _sums?: {
            avgSkillSum: number;
            growthSum: number;
            courseCompletionSum: number;
            contestSum: number;
            assessmentSum: number;
            consistencySum: number;
            trackedStudentCount?: number;
          };
          _activeStudentLastSeenAt?: Record<string, string>;
        };

      const prevActiveMap = prevOverview._activeStudentLastSeenAt ?? {};
      const nextActiveMap: Record<string, string> = {};
      let removedCount = 0;

      for (const [uid, lastSeenIso] of Object.entries(prevActiveMap)) {
        if (
          enrolledStudentIds.has(uid) &&
          typeof lastSeenIso === 'string' &&
          isWithinActivityWindow(lastSeenIso, now)
        ) {
          nextActiveMap[uid] = lastSeenIso;
        } else {
          removedCount += 1;
        }
      }

      const nextTotalStudents = enrolledStudentIds.size;
      const nextActiveStudents = Object.keys(nextActiveMap).length;
      const changed =
        removedCount > 0 ||
        prevOverview.activeStudents !== nextActiveStudents ||
        prevOverview.totalStudents !== nextTotalStudents;

      if (!changed) {
        return { updated: false, removedCount: 0, platformTouched: false };
      }

      const prevSums = prevOverview._sums ?? {
        avgSkillSum: 0,
        growthSum: 0,
        courseCompletionSum: 0,
        contestSum: 0,
        assessmentSum: 0,
        consistencySum: 0,
        trackedStudentCount: 0,
      };
      const cohortSize = Math.max(
        prevSums.trackedStudentCount ?? 0,
        nextActiveStudents,
      );
      const avgSkill = cohortSize > 0 ? prevSums.avgSkillSum / cohortSize : 0;
      const avgGrowth = cohortSize > 0 ? prevSums.growthSum / cohortSize : 0;
      const avgCourseCompletion =
        cohortSize > 0 ? prevSums.courseCompletionSum / cohortSize : 0;
      const avgContest = cohortSize > 0 ? prevSums.contestSum / cohortSize : 0;
      const avgAssessment =
        cohortSize > 0 ? prevSums.assessmentSum / cohortSize : 0;
      const avgConsistency =
        cohortSize > 0 ? prevSums.consistencySum / cohortSize : 0;
      const participation =
        nextTotalStudents > 0
          ? (nextActiveStudents / nextTotalStudents) * 100
          : 0;

      const cpi = computeCollegePerformanceIndex({
        avgSkill,
        growth: avgGrowth,
        courseCompletion: avgCourseCompletion,
        contest: avgContest,
        assessment: avgAssessment,
        participation,
        consistency: avgConsistency,
        actualSampleSize: nextActiveStudents,
        minimumSampleSize: minSampleSize,
      });

      const refreshedAtIso = now.toISOString();
      const totalSubProcessed = prevOverview.totalSubmissionsProcessed ?? 0;
      const acceptedSubProcessed = prevOverview.acceptedSubmissionsProcessed ?? 0;
      const tenantName =
        typeof prevOverview.tenantName === 'string' &&
        prevOverview.tenantName.trim()
          ? prevOverview.tenantName
          : typeof tenantData['name'] === 'string' && tenantData['name'].trim()
            ? tenantData['name']
            : tenantId;

      tx.set(
        tenantOverviewRef,
        {
          totalStudents: nextTotalStudents,
          activeStudents: nextActiveStudents,
          collegePerformanceIndex: cpi,
          _activeStudentLastSeenAt: nextActiveMap,
          updatedAt: refreshedAtIso,
          updatedAtServer: serverTs,
        },
        { merge: true },
      );

      let platformTouched = false;
      if (platformSnap.exists) {
        const prevPlatform =
          platformSnap.data() as Partial<PlatformAnalyticsOverviewSnapshot>;
        const tenantSummaries: Record<string, PlatformTopCollegeEntry> = {
          ...(prevPlatform.tenantSummaries ?? {}),
          [tenantId]: {
            tenantId,
            tenantName,
            cpiScore: cpi.normalizedScore,
            activeStudents: nextActiveStudents,
            totalStudents: nextTotalStudents,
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
        const globalTotalStudents = allColleges.reduce(
          (s, c) => s + c.totalStudents,
          0,
        );
        const globalActiveStudents = allColleges.reduce(
          (s, c) => s + c.activeStudents,
          0,
        );
        const globalAvgGrowth =
          totalTenants > 0
            ? round2(
                allColleges.reduce((s, c) => s + c.avgGrowthScore, 0) /
                  totalTenants,
              )
            : 0;
        const globalAvgPassRate =
          totalTenants > 0
            ? round2(
                allColleges.reduce((s, c) => s + c.passRate, 0) / totalTenants,
              )
            : 0;

        tx.set(
          platformOverviewRef,
          {
            globalKpis: {
              totalTenants,
              activeTenants: totalTenants,
              totalStudents: globalTotalStudents,
              activeStudents: globalActiveStudents,
              totalSubmissionsProcessed:
                prevPlatform.globalKpis?.totalSubmissionsProcessed ?? 0,
              avgGrowthScore: globalAvgGrowth,
              avgPassRate: globalAvgPassRate,
            },
            topColleges,
            tenantSummaries,
            updatedAt: refreshedAtIso,
            updatedAtServer: serverTs,
          },
          { merge: true },
        );
        platformTouched = true;
      }

      return {
        updated: true,
        removedCount,
        platformTouched,
      };
    });

    if (txResult.updated) {
      tenantsUpdated += 1;
      expiredStudentsRemoved += txResult.removedCount;
      if (txResult.platformTouched) {
        platformUpdated = true;
      }
    }
  }

  return {
    tenantsChecked,
    tenantsUpdated,
    expiredStudentsRemoved,
    platformUpdated,
  };
}

/**
 * Fallback recovery relay for `growthEventsOutbox` entries that remained PENDING after a
 * judge-worker Redis outage or crash. Consumes via `processGrowthOrSubmissionEvent`
 * (idempotent via `analyticsProcessedEvents/{dedupId}`) and marks outbox COMPLETED.
 */
export async function relayPendingGrowthOutboxFromBackground(deps: {
  db: admin.firestore.Firestore;
  now?: () => Date;
  limit?: number;
  leaseMs?: number;
}): Promise<number> {
  const nowFn = deps.now ?? (() => new Date());
  const limit = deps.limit ?? 25;
  const leaseMs = deps.leaseMs ?? 30_000;

  const pendingSnap = await deps.db
    .collection('growthEventsOutbox')
    .where('status', '==', 'PENDING')
    .limit(limit)
    .get();

  let recovered = 0;

  for (const doc of pendingSnap.docs) {
    const outboxId = doc.id;
    const outboxRef = deps.db.collection('growthEventsOutbox').doc(outboxId);

    const claimedPayload = await deps.db.runTransaction(async (tx) => {
      const snap = await tx.get(outboxRef);
      if (!snap.exists) {
        return null;
      }
      const data = snap.data() ?? {};
      if (data['status'] === 'COMPLETED' || !data['payload']) {
        return null;
      }
      const nowMs = nowFn().getTime();
      const leaseExpiresAtMs = Number(data['relayLeaseExpiresAtMs'] ?? 0);
      if (leaseExpiresAtMs > nowMs) {
        return null;
      }
      const parsed = growthEventJobSchema.parse(data['payload']);
      tx.set(
        outboxRef,
        {
          relayLeaseExpiresAtMs: nowMs + leaseMs,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      return parsed;
    });

    if (!claimedPayload) {
      continue;
    }

    try {
      await processGrowthOrSubmissionEvent(claimedPayload, {
        db: deps.db,
        now: nowFn,
      });

      const subRef = deps.db
        .collection('submissions')
        .doc(claimedPayload.submissionId);
      const serverTs = admin.firestore.FieldValue.serverTimestamp();
      const publishedAt = nowFn().toISOString();

      await deps.db.runTransaction(async (tx) => {
        const subSnap = await tx.get(subRef);
        tx.set(
          outboxRef,
          {
            status: 'COMPLETED',
            publishedAt,
            updatedAt: serverTs,
          },
          { merge: true },
        );
        if (subSnap.exists) {
          const subData = subSnap.data() ?? {};
          if (subData['tenantId'] === claimedPayload.tenantId) {
            tx.set(
              subRef,
              {
                growthEventEnqueued: true,
                updatedAt: serverTs,
              },
              { merge: true },
            );
          }
        }
      });

      recovered += 1;
    } catch {
      // Release lease on error so next tick or judge-worker retry can recover
      await outboxRef.set(
        {
          relayLeaseExpiresAtMs: 0,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
  }

  return recovered;
}
