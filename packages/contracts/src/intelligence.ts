import type { DifficultyLevel, Verdict } from './enums.js';

export type SkillConfidenceLabel = 'LOW' | 'MEDIUM' | 'HIGH';

export type SkillCategory =
  | 'ROOT'
  | 'LANGUAGES'
  | 'DSA'
  | 'SQL'
  | 'CORE_CS'
  | 'DEVELOPMENT'
  | 'CAREER';

export interface SkillNode {
  id: string;
  slug: string;
  name: string;
  category: SkillCategory;
  parentId: string | null;
  prerequisiteIds: string[];
  description: string;
  difficultyBaseline: DifficultyLevel;
  order: number;
}

export interface GrowthScoreWeights {
  problemSolving: number;
  skillMastery: number;
  difficultyProgression: number;
  consistency: number;
  contest: number;
  assessment: number;
  codeQuality: number;
}

export interface GrowthScoreComponentScores {
  problemSolving: number;
  skillMastery: number;
  difficultyProgression: number;
  consistency: number;
  contest: number;
  assessment: number;
  codeQuality: number;
}

export interface GrowthScoreConfig {
  version: string;
  weights: GrowthScoreWeights;
  easyOnlyMasteryCap: number;
  mediumUnlockedMasteryCap: number;
  confidenceThresholds: {
    mediumMin: number;
    highMin: number;
  };
}

export interface GrowthScoreBreakdown {
  version: string;
  overallScore: number;
  confidence: SkillConfidenceLabel;
  evidenceCount: number;
  components: GrowthScoreComponentScores;
  weights: GrowthScoreWeights;
}

export type RecommendationRuleType =
  | 'PREREQUISITE_REINFORCEMENT'
  | 'DIFFICULTY_STEP_UP'
  | 'INACTIVITY_REENTRY'
  | 'DIAGNOSTIC_LOW_EVIDENCE';

export type RecommendationStatus =
  | 'ACTIVE'
  | 'PINNED'
  | 'OVERRIDDEN'
  | 'DISMISSED';

export type RecommendationOverrideAction = 'PIN' | 'OVERRIDE' | 'DISMISS';

export interface SkillRecommendation {
  id: string;
  skillId: string;
  skillName: string;
  ruleType: RecommendationRuleType;
  priority: number;
  title: string;
  reason: string;
  suggestedDifficulty: DifficultyLevel;
  recommendedSkillId: string;
  actionLabel: string;
  status: RecommendationStatus;
  overrideReason?: string;
  overriddenBy?: string;
  overriddenAt?: string;
  targetMastery?: number;
}

export type StudentHealthState = 'HEALTHY' | 'ATTENTION' | 'CRITICAL';

export interface UserSkillSnapshot {
  id: string;
  userId: string;
  tenantId: string;
  skillId: string;
  masteryScore: number;
  confidence: SkillConfidenceLabel;
  evidenceCount: number;
  solvedCount: number;
  attemptCount: number;
  distinctEasySolved: number;
  distinctMediumSolved: number;
  distinctHardSolved: number;
  solvedProblemIds: string[];
  attemptedProblemIds: string[];
  recentVerdicts: Partial<Record<Verdict, number>>;
  recentFailureCount: number;
  consecutiveSuccessCount: number;
  averageCodeQuality: number;
  lastPracticedAt?: string;
  updatedAt: string;
}

export interface Student360Snapshot {
  id: string;
  tenantId: string;
  userId: string;
  displayName?: string;
  departmentId?: string;
  batchId?: string;
  sectionId?: string;
  growthScore: number;
  growthBreakdown: GrowthScoreBreakdown;
  confidence: SkillConfidenceLabel;
  evidenceCount: number;
  healthState: StudentHealthState;
  healthReasons: string[];
  skillMasteryMap: Record<string, number>;
  solvedByDifficulty: Record<DifficultyLevel, number>;
  totalSubmissions: number;
  acceptedSubmissions: number;
  streakDays: number;
  contestScore: number;
  assessmentScore: number;
  courseCompletionRate: number;
  recentVerdicts: Partial<Record<Verdict, number>>;
  lastActiveAt?: string;
  updatedAt: string;
}

export interface MentorStudentOverviewItem {
  studentId: string;
  displayName?: string;
  departmentId?: string;
  batchId?: string;
  sectionId?: string;
  growthScore: number;
  confidence: SkillConfidenceLabel;
  evidenceCount: number;
  healthState: StudentHealthState;
  reasons: string[];
  skillMasteryMap?: Record<string, number>;
  lastActiveAt?: string;
}

export interface MentorInterventionRecord {
  id: string;
  tenantId: string;
  studentId: string;
  skillId: string;
  action: RecommendationOverrideAction;
  practiceSetTitle: string;
  guidanceNote: string;
  beforeMastery: number;
  afterMastery: number;
  targetMastery: number;
  targetSkillId?: string;
  createdBy: string;
  createdByRole: string;
  idempotencyKey?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MentorOverviewResponse {
  tenantId: string;
  mentorUid: string;
  totalAssignedStudents: number;
  summaryCounts: Record<StudentHealthState, number>;
  students: MentorStudentOverviewItem[];
}

export interface CollegePerformanceIndexWeights {
  avgSkill: number;
  growth: number;
  courseCompletion: number;
  contest: number;
  assessment: number;
  participation: number;
  consistency: number;
}

export interface CollegePerformanceIndex {
  version: string;
  normalizedScore: number | null;
  eligible: boolean;
  minimumSampleSize: number;
  actualSampleSize: number;
  reason?: string;
  components: {
    avgSkill: number;
    growth: number;
    courseCompletion: number;
    contest: number;
    assessment: number;
    participation: number;
    consistency: number;
  };
  weights: CollegePerformanceIndexWeights;
}

export interface HeatmapCell {
  avgMastery: number;
  learnerCount: number;
  masterySum: number;
}

export interface SkillGapEntry {
  skillId: string;
  avgMastery: number;
  gapScore: number;
  learnerCount: number;
  lowMasteryCount: number;
}

export interface TenantAnalyticsOverviewSnapshot {
  id: string;
  tenantId: string;
  tenantName?: string;
  totalStudents: number;
  activeStudents: number;
  totalSubmissionsProcessed: number;
  acceptedSubmissionsProcessed: number;
  departmentHeatmaps: Record<string, Record<string, HeatmapCell>>;
  batchHeatmaps: Record<string, Record<string, HeatmapCell>>;
  skillSummaryMap: Record<string, HeatmapCell & { lowMasteryCount: number }>;
  skillGapHeatmap: SkillGapEntry[];
  weakSkills: SkillGapEntry[];
  assignmentCompletion: {
    completedCount: number;
    totalAssignedCount: number;
    completionRate: number;
  };
  collegePerformanceIndex: CollegePerformanceIndex;
  updatedAt: string;
}

export interface PlatformTopCollegeEntry {
  tenantId: string;
  tenantName: string;
  cpiScore: number | null;
  activeStudents: number;
  totalStudents: number;
  avgGrowthScore: number;
  passRate: number;
}

export interface PlatformAnalyticsOverviewSnapshot {
  id: string;
  globalKpis: {
    totalTenants: number;
    activeTenants: number;
    totalStudents: number;
    activeStudents: number;
    totalSubmissionsProcessed: number;
    avgGrowthScore: number;
    avgPassRate: number;
  };
  topColleges: PlatformTopCollegeEntry[];
  tenantSummaries: Record<string, PlatformTopCollegeEntry>;
  systemHealth: {
    status: 'HEALTHY' | 'DEGRADED';
    analyticsPipelineStatus: 'ACTIVE' | 'IDLE';
    lastEventProcessedAt?: string;
    totalEventsProcessed: number;
  };
  updatedAt: string;
}
