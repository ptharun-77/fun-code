import {
  DifficultyLevel,
  type MentorOverviewResponse,
  type SkillNode,
  type SkillRecommendation,
  type Student360Snapshot,
  type UserSkillSnapshot,
  Verdict,
} from '@fun-code/contracts';
import type { User as FirebaseUser } from 'firebase/auth';
import { apiRequestJson } from '../../lib/apiClient';

export interface Student360Response {
  tenantId: string;
  studentId: string;
  materialized: boolean;
  snapshot: Student360Snapshot;
  skills: UserSkillSnapshot[];
  recommendations: SkillRecommendation[];
}

export interface InterventionOverrideInput {
  action: 'PIN' | 'OVERRIDE' | 'DISMISS';
  reason: string;
  targetSkillId?: string;
  customTitle?: string;
}

export interface InterventionLogEntry {
  id: string;
  studentId: string;
  skillId: string;
  action: 'PIN' | 'OVERRIDE' | 'DISMISS';
  practiceSetTitle: string;
  guidanceNote: string;
  beforeMastery: number;
  afterMastery: number;
  targetMastery: number;
  createdAt: string;
}

export async function fetchMentorOverview(
  tenantId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<MentorOverviewResponse> {
  return apiRequestJson<MentorOverviewResponse>(
    '/api/v1/analytics/mentor/overview',
    { tenantId, firebaseUser },
  );
}

export async function fetchStudent360(
  tenantId: string,
  studentId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<Student360Response> {
  return apiRequestJson<Student360Response>(
    `/api/v1/students/${encodeURIComponent(studentId)}/360`,
    { tenantId, firebaseUser },
  );
}

export async function fetchSkillGraph(
  firebaseUser?: FirebaseUser | null,
): Promise<SkillNode[]> {
  return apiRequestJson<SkillNode[]>('/api/v1/intelligence/skills', {
    firebaseUser,
  });
}

export async function submitRecommendationOverride(
  tenantId: string,
  studentId: string,
  skillId: string,
  input: InterventionOverrideInput,
  firebaseUser?: FirebaseUser | null,
): Promise<Record<string, unknown>> {
  return apiRequestJson<Record<string, unknown>>(
    `/api/v1/intelligence/students/${encodeURIComponent(studentId)}/recommendations/${encodeURIComponent(skillId)}/override`,
    {
      method: 'POST',
      body: input,
      tenantId,
      firebaseUser,
    },
  );
}

export const SAMPLE_MENTOR_OVERVIEW: MentorOverviewResponse = {
  tenantId: 'mit-eng',
  mentorUid: 'mentor-1',
  totalAssignedStudents: 4,
  summaryCounts: {
    HEALTHY: 2,
    ATTENTION: 1,
    CRITICAL: 1,
  },
  students: [
    {
      studentId: 'stu-arjun',
      displayName: 'Arjun Menon',
      departmentId: 'CSE',
      batchId: 'CSE-2026',
      sectionId: 'Sec-A',
      growthScore: 41.5,
      confidence: 'HIGH',
      evidenceCount: 12,
      healthState: 'CRITICAL',
      reasons: ['3 failed attempts on DP', 'Low accuracy on state transitions'],
      lastActiveAt: '2026-12-22T09:30:00.000Z',
    },
    {
      studentId: 'stu-priya',
      displayName: 'Priya Nair',
      departmentId: 'CSE',
      batchId: 'CSE-2026',
      sectionId: 'Sec-B',
      growthScore: 63.0,
      confidence: 'MEDIUM',
      evidenceCount: 5,
      healthState: 'ATTENTION',
      reasons: ['Inactive for 8 days', '2 TLE verdicts on trees-graphs'],
      lastActiveAt: '2026-12-17T14:20:00.000Z',
    },
    {
      studentId: 'stu-kavya',
      displayName: 'Kavya Sharma',
      departmentId: 'IT',
      batchId: 'IT-2026',
      sectionId: 'Sec-A',
      growthScore: 86.2,
      confidence: 'HIGH',
      evidenceCount: 18,
      healthState: 'HEALTHY',
      reasons: ['Consistent 14-day practice streak', 'Strong Hard-level accuracy'],
      lastActiveAt: '2026-12-25T06:40:00.000Z',
    },
    {
      studentId: 'stu-rohan',
      displayName: 'Rohan Kulkarni',
      departmentId: 'CSE',
      batchId: 'CSE-2026',
      sectionId: 'Sec-A',
      growthScore: 78.4,
      confidence: 'HIGH',
      evidenceCount: 11,
      healthState: 'HEALTHY',
      reasons: ['Steady Medium progression across Arrays & SQL'],
      lastActiveAt: '2026-12-24T19:10:00.000Z',
    },
  ],
};

function makeSample360(
  studentId: string,
  displayName: string,
  batchId: string,
  healthState: 'HEALTHY' | 'ATTENTION' | 'CRITICAL',
  growthScore: number,
  dpScore: number,
  treesScore: number,
  arraysScore: number,
  sqlScore: number,
): Student360Response {
  return {
    tenantId: 'mit-eng',
    studentId,
    materialized: true,
    snapshot: {
      id: studentId,
      tenantId: 'mit-eng',
      userId: studentId,
      displayName,
      departmentId: 'CSE',
      batchId,
      sectionId: 'Sec-A',
      growthScore,
      growthBreakdown: {
        version: '1.0.0',
        overallScore: growthScore,
        confidence: 'HIGH',
        evidenceCount: 12,
        components: {
          problemSolving: growthScore,
          skillMastery: Math.round((dpScore + treesScore + arraysScore + sqlScore) / 4),
          difficultyProgression: 60,
          consistency: 70,
          contest: 55,
          assessment: 72,
          codeQuality: 85,
        },
        weights: {
          problemSolving: 0.25,
          skillMastery: 0.2,
          difficultyProgression: 0.15,
          consistency: 0.15,
          contest: 0.1,
          assessment: 0.1,
          codeQuality: 0.05,
        },
      },
      confidence: 'HIGH',
      evidenceCount: 12,
      healthState,
      healthReasons:
        healthState === 'CRITICAL'
          ? ['3 failed attempts on DP']
          : ['Steady progress'],
      skillMasteryMap: {
        'dynamic-programming': dpScore,
        'trees-graphs': treesScore,
        'arrays-hashing': arraysScore,
        'sql-joins': sqlScore,
      },
      solvedByDifficulty: {
        [DifficultyLevel.EASY]: 8,
        [DifficultyLevel.MEDIUM]: 4,
        [DifficultyLevel.HARD]: healthState === 'HEALTHY' ? 3 : 0,
      },
      totalSubmissions: 20,
      acceptedSubmissions: healthState === 'CRITICAL' ? 9 : 15,
      streakDays: healthState === 'CRITICAL' ? 1 : 9,
      contestScore: 55,
      assessmentScore: 72,
      courseCompletionRate: 68,
      recentVerdicts: {
        [Verdict.ACCEPTED]: 9,
        [Verdict.WRONG_ANSWER]: 3,
      },
      lastActiveAt: '2026-12-22T09:30:00.000Z',
      updatedAt: '2026-12-25T07:00:00.000Z',
    },
    skills: [
      {
        id: 'dynamic-programming',
        userId: studentId,
        tenantId: 'mit-eng',
        skillId: 'dynamic-programming',
        masteryScore: dpScore,
        confidence: 'HIGH',
        evidenceCount: 8,
        solvedCount: 2,
        attemptCount: 7,
        distinctEasySolved: 1,
        distinctMediumSolved: 1,
        distinctHardSolved: 0,
        solvedProblemIds: ['coin-change'],
        attemptedProblemIds: ['coin-change', 'knapsack', 'edit-distance'],
        recentVerdicts: { [Verdict.WRONG_ANSWER]: 3, [Verdict.ACCEPTED]: 2 },
        recentFailureCount: healthState === 'CRITICAL' ? 3 : 0,
        consecutiveSuccessCount: 0,
        averageCodeQuality: 78,
        updatedAt: '2026-12-22T09:30:00.000Z',
      },
      {
        id: 'trees-graphs',
        userId: studentId,
        tenantId: 'mit-eng',
        skillId: 'trees-graphs',
        masteryScore: treesScore,
        confidence: 'MEDIUM',
        evidenceCount: 5,
        solvedCount: 4,
        attemptCount: 6,
        distinctEasySolved: 2,
        distinctMediumSolved: 2,
        distinctHardSolved: 0,
        solvedProblemIds: ['bfs-level'],
        attemptedProblemIds: ['bfs-level'],
        recentVerdicts: { [Verdict.ACCEPTED]: 4 },
        recentFailureCount: 0,
        consecutiveSuccessCount: 2,
        averageCodeQuality: 84,
        updatedAt: '2026-12-22T09:30:00.000Z',
      },
      {
        id: 'arrays-hashing',
        userId: studentId,
        tenantId: 'mit-eng',
        skillId: 'arrays-hashing',
        masteryScore: arraysScore,
        confidence: 'HIGH',
        evidenceCount: 10,
        solvedCount: 9,
        attemptCount: 10,
        distinctEasySolved: 5,
        distinctMediumSolved: 4,
        distinctHardSolved: 0,
        solvedProblemIds: ['two-sum'],
        attemptedProblemIds: ['two-sum'],
        recentVerdicts: { [Verdict.ACCEPTED]: 9 },
        recentFailureCount: 0,
        consecutiveSuccessCount: 5,
        averageCodeQuality: 91,
        updatedAt: '2026-12-22T09:30:00.000Z',
      },
      {
        id: 'sql-joins',
        userId: studentId,
        tenantId: 'mit-eng',
        skillId: 'sql-joins',
        masteryScore: sqlScore,
        confidence: 'MEDIUM',
        evidenceCount: 4,
        solvedCount: 3,
        attemptCount: 4,
        distinctEasySolved: 2,
        distinctMediumSolved: 1,
        distinctHardSolved: 0,
        solvedProblemIds: ['combine-tables'],
        attemptedProblemIds: ['combine-tables'],
        recentVerdicts: { [Verdict.ACCEPTED]: 3 },
        recentFailureCount: 0,
        consecutiveSuccessCount: 2,
        averageCodeQuality: 88,
        updatedAt: '2026-12-22T09:30:00.000Z',
      },
    ],
    recommendations: [
      {
        id: 'rec-dp-1',
        skillId: 'dynamic-programming',
        skillName: 'Dynamic Programming',
        ruleType: 'PREREQUISITE_REINFORCEMENT',
        priority: 1,
        title: 'Reinforce 1D DP State Transitions',
        reason: '3 consecutive failed attempts detected on DP problems',
        suggestedDifficulty: DifficultyLevel.EASY,
        recommendedSkillId: 'recursion-backtracking',
        actionLabel: 'Practice prerequisite',
        status: 'ACTIVE',
      },
    ],
  };
}

export const SAMPLE_STUDENT_360_MAP: Record<string, Student360Response> = {
  'stu-arjun': makeSample360(
    'stu-arjun',
    'Arjun Menon',
    'CSE-2026',
    'CRITICAL',
    41.5,
    28,
    46,
    74,
    62,
  ),
  'stu-priya': makeSample360(
    'stu-priya',
    'Priya Nair',
    'CSE-2026',
    'ATTENTION',
    63.0,
    48,
    52,
    80,
    71,
  ),
  'stu-kavya': makeSample360(
    'stu-kavya',
    'Kavya Sharma',
    'IT-2026',
    'HEALTHY',
    86.2,
    79,
    88,
    92,
    85,
  ),
  'stu-rohan': makeSample360(
    'stu-rohan',
    'Rohan Kulkarni',
    'CSE-2026',
    'HEALTHY',
    78.4,
    64,
    76,
    86,
    82,
  ),
};
