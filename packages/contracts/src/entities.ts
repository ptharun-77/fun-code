import {
  AcademicEntityStatus,
  AccountStatus,
  AiMessageRole,
  AssessmentType,
  AssignmentStatus,
  CheckerType,
  ContestStatus,
  DifficultyLevel,
  MentorAssignmentScope,
  ProblemCompletionStatus,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVisibility,
  ProgrammingLanguage,
  Role,
  SubmissionStatus,
  TenantStatus,
  Verdict,
} from './enums.js';

export interface BaseEntity {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantScopedEntity extends BaseEntity {
  tenantId: string;
}

export interface User extends BaseEntity {
  email: string;
  displayName: string;
  avatarUrl?: string;
  status: AccountStatus;
  globalRole?: Role;
  defaultTenantId?: string;
  lastLoginAt?: string;
}

export interface Tenant extends BaseEntity {
  name: string;
  slug: string;
  status: TenantStatus;
  domain?: string;
  logoUrl?: string;
  plan: string;
  settings: Record<string, unknown>;
}

export interface Membership extends TenantScopedEntity {
  userId: string;
  role: Role;
  status: AccountStatus;
  department?: string;
  invitedBy?: string;
  joinedAt?: string;
}

export interface StudentProfile extends TenantScopedEntity {
  userId: string;
  rollNumber?: string;
  batch?: string;
  graduationYear?: number;
  department?: string;
  bio?: string;
  preferredLanguage?: ProgrammingLanguage;
  skills: string[];
  xpTotal: number;
  streakDays: number;
}

export interface Problem extends TenantScopedEntity {
  problemNumber?: number;
  slug: string;
  title: string;
  difficulty: DifficultyLevel;
  visibility: ProblemVisibility;
  status: ProblemStatus;
  tags: string[];
  skills?: string[];
  supportedLanguages?: string[];
  submissionsCount?: number;
  currentVersionId?: string;
  draftVersionId?: string;
  authorId: string;
  isPublic: boolean;
  publishedAt?: string;
  reviewComment?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewDecision?: ProblemReviewAction;
  deletedAt?: string;
}

export interface SampleTestCase {
  input: string;
  expectedOutput: string;
  explanation?: string;
}

export interface CheckerConfig {
  type: CheckerType;
  floatTolerance?: number;
  sqlSchema?: string;
  sqlSeed?: string;
}

export interface ProblemVersion extends TenantScopedEntity {
  problemId: string;
  versionNumber: number;
  status?: ProblemStatus;
  statementMarkdown: string;
  inputFormat: string;
  outputFormat: string;
  constraintsMarkdown: string;
  sampleTestCases: SampleTestCase[];
  supportedLanguages: string[];
  starterCodeByLanguage: Record<string, string>;
  timeLimitMs: number;
  memoryLimitMb: number;
  checkerConfig?: CheckerConfig;
  createdBy: string;
  reviewComment?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  publishedAt?: string;
}

export type TestCaseCategory = 'sample' | 'hidden' | 'boundary' | 'stress';

export interface TestCaseDefinition {
  id: string;
  input: string;
  expectedOutput: string;
  isHidden: boolean;
  weight: number;
  category?: TestCaseCategory;
  explanation?: string;
  sqlSchema?: string;
  sqlSeed?: string;
}

/**
 * Server-only test suite entity. Must never be exposed to client reads or public APIs.
 */
export interface TestSuite extends TenantScopedEntity {
  readonly serverOnly: true;
  problemId: string;
  problemVersionId: string;
  testCases: TestCaseDefinition[];
  privateEditorialMarkdown?: string;
  totalWeight: number;
  createdBy: string;
}

export interface PublicProblemSummary {
  id: string;
  problemNumber?: number;
  slug: string;
  title: string;
  difficulty: DifficultyLevel;
  visibility: ProblemVisibility;
  status: ProblemStatus;
  tags: string[];
  skills: string[];
  supportedLanguages: string[];
  submissionsCount: number;
  currentVersionId?: string;
  isPublic: boolean;
  publishedAt?: string;
  completionStatus?: ProblemCompletionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PublicProblemVersion {
  id: string;
  problemId: string;
  versionNumber: number;
  statementMarkdown: string;
  inputFormat: string;
  outputFormat: string;
  constraintsMarkdown: string;
  sampleTestCases: SampleTestCase[];
  supportedLanguages: string[];
  starterCodeByLanguage: Record<string, string>;
  timeLimitMs: number;
  memoryLimitMb: number;
  checkerConfig?: {
    type: CheckerType;
    floatTolerance?: number;
    sqlSchema?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface PublicProblemDetail {
  problem: PublicProblemSummary;
  version: PublicProblemVersion;
}

export interface SubmissionTestcaseResult extends TenantScopedEntity {
  submissionId: string;
  testcaseId: string;
  isHidden: boolean;
  verdict: Verdict;
  passed: boolean;
  runtimeMs: number;
  memoryKb: number;
  actualOutput?: string;
  expectedOutput?: string;
  errorMessage?: string;
}

export interface Submission extends TenantScopedEntity {
  userId: string;
  problemId: string;
  problemVersionId: string;
  languageId: string;
  sourceCode: string;
  status: SubmissionStatus;
  verdict?: Verdict;
  score: number;
  passedTestCount: number;
  totalTestCount: number;
  passedCount?: number;
  totalCount?: number;
  executionTimeMs?: number;
  memoryUsedKb?: number;
  runtimeMs?: number;
  memoryKb?: number;
  compileOutput?: string;
  errorMessage?: string;
  contestId?: string;
  assignmentId?: string;
  assessmentId?: string;
  growthEventEnqueued?: boolean;
  queuedAt: string;
  completedAt?: string;
}

export interface SkillSnapshot extends TenantScopedEntity {
  userId: string;
  capturedAt: string;
  overallScore: number;
  topicScores: Record<string, number>;
  solvedByDifficulty: Record<DifficultyLevel, number>;
  recentVerdicts: Partial<Record<Verdict, number>>;
}

export interface Assignment extends TenantScopedEntity {
  title: string;
  description: string;
  problemIds: string[];
  batch?: string;
  dueAt: string;
  status: AssignmentStatus;
  createdBy: string;
}

export interface Assessment extends TenantScopedEntity {
  title: string;
  description: string;
  type: AssessmentType;
  problemIds: string[];
  durationMinutes: number;
  startsAt: string;
  endsAt: string;
  proctored: boolean;
  status: AssignmentStatus;
  createdBy: string;
}

export interface Contest extends TenantScopedEntity {
  title: string;
  slug: string;
  description: string;
  problemIds: string[];
  startsAt: string;
  endsAt: string;
  status: ContestStatus;
  isRated: boolean;
  visibility: ProblemVisibility;
  createdBy: string;
}

export interface AiSession extends TenantScopedEntity {
  userId: string;
  problemId?: string;
  submissionId?: string;
  title: string;
  model: string;
  messageCount: number;
  lastMessageAt?: string;
}

export interface AiMessage extends TenantScopedEntity {
  sessionId: string;
  userId: string;
  role: AiMessageRole;
  content: string;
  tokenCount?: number;
}

export interface ActivityEvent extends TenantScopedEntity {
  userId: string;
  eventType: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  occurredAt: string;
}

export interface GrowthEvent extends TenantScopedEntity {
  userId: string;
  metric: string;
  delta: number;
  newValue: number;
  sourceEventId: string;
  occurredAt: string;
}

export interface Certificate extends TenantScopedEntity {
  userId: string;
  recipientName: string;
  title: string;
  verificationCode: string;
  isPublic: boolean;
  issuedAt: string;
  expiresAt?: string;
  storageKey?: string;
  revokedAt?: string;
}

export interface AuditLog extends TenantScopedEntity {
  actorId: string;
  actorRole: Role;
  action: string;
  targetType: string;
  targetId: string;
  ipAddress?: string;
  userAgent?: string;
  changes?: Record<string, unknown>;
  occurredAt: string;
}

export interface UsageEvent extends TenantScopedEntity {
  actorId?: string;
  usageType: string;
  quantity: number;
  unit: string;
  idempotencyKey: string;
  metadata: Record<string, unknown>;
  occurredAt: string;
}

export interface TenantUsage extends TenantScopedEntity {
  periodKey: string;
  submissionsCount: number;
  aiRequestsCount: number;
  storageBytesUsed: number;
  activeUsersCount: number;
  computeSecondsUsed: number;
}

export interface UserNotification extends TenantScopedEntity {
  userId: string;
  title: string;
  message: string;
  read: boolean;
  readAt?: string;
}

export interface Campus extends TenantScopedEntity {
  name: string;
  code: string;
  address?: string;
  status: AcademicEntityStatus;
}

export interface Department extends TenantScopedEntity {
  campusId?: string;
  name: string;
  code: string;
  status: AcademicEntityStatus;
}

export interface Program extends TenantScopedEntity {
  departmentId: string;
  name: string;
  code: string;
  durationYears: number;
  status: AcademicEntityStatus;
}

export interface AcademicYear extends TenantScopedEntity {
  label: string;
  startsAt: string;
  endsAt: string;
  isCurrent: boolean;
  status: AcademicEntityStatus;
}

export interface Batch extends TenantScopedEntity {
  programId: string;
  academicYearId?: string;
  name: string;
  graduationYear: number;
  status: AcademicEntityStatus;
}

export interface Section extends TenantScopedEntity {
  batchId: string;
  name: string;
  capacity?: number;
  status: AcademicEntityStatus;
}

export interface StudentRecord extends TenantScopedEntity {
  userId: string;
  registerNo: string;
  email: string;
  displayName: string;
  campusId?: string;
  departmentId?: string;
  programId?: string;
  academicYearId?: string;
  batchId?: string;
  sectionId?: string;
  status: AccountStatus;
}

export interface StudentTransferHistory extends TenantScopedEntity {
  studentId: string;
  fromBatchId?: string;
  toBatchId: string;
  fromSectionId?: string;
  toSectionId?: string;
  reason: string;
  transferredBy: string;
  transferredAt: string;
}

export interface MentorAssignment extends TenantScopedEntity {
  mentorUid: string;
  scopeType: MentorAssignmentScope;
  targetId: string;
  active: boolean;
  assignedBy: string;
  endedBy?: string;
  endedAt?: string;
}

export interface CsvPreviewValidRow {
  rowNumber: number;
  registerNo: string;
  email: string;
  displayName: string;
  role: Role;
  department?: string;
  program?: string;
  batch?: string;
  section?: string;
}

export interface CsvPreviewRowIssue {
  rowNumber: number;
  email?: string;
  registerNo?: string;
  reason: string;
}

export interface StudentCsvPreviewReport {
  tenantId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  totalRows: number;
  validCount: number;
  duplicateEmailCount: number;
  duplicateRegisterNoCount: number;
  malformedCount: number;
  validRows: CsvPreviewValidRow[];
  duplicateEmails: CsvPreviewRowIssue[];
  duplicateRegisterNos: CsvPreviewRowIssue[];
  malformedRows: CsvPreviewRowIssue[];
  appliedOptions?: {
    defaultBatchId?: string;
    defaultSectionId?: string;
    sendInvitationEmails: boolean;
  };
  contentSha256?: string;
  quota: {
    activeUsersCurrent: number;
    activeUsersLimit: number;
    remainingSeats: number;
    exceedsQuota: boolean;
  };
}
