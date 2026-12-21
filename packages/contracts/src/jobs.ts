import {
  BackgroundJobType,
  DifficultyLevel,
  ProgrammingLanguage,
  QueueName,
  Role,
  Verdict,
} from './enums.js';

export type JudgeJobMode = 'run' | 'submit';

export interface RuntimeExecutionSpec {
  dockerImage: string;
  compileCmd: string | null;
  runCmd: string;
  cpuLimit: number;
  memoryMb: number;
  timeoutMs: number;
}

export interface JudgeSubmissionJobPayload {
  submissionId: string;
  tenantId: string;
  userId: string;
  problemId: string;
  problemVersionId: string;
  languageId: string;
  language?: ProgrammingLanguage;
  sourceCode: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  runtime: RuntimeExecutionSpec;
  correlationId: string;
  mode?: JudgeJobMode;
  priority?: number;
  testSuiteId?: string;
}

export interface GrowthEventJobPayload {
  submissionId: string;
  tenantId: string;
  userId: string;
  problemId: string;
  problemVersionId: string;
  verdict: Verdict;
  score: number;
  passedCount: number;
  totalCount: number;
  completedAt: string;
  idempotencyKey: string;
  eventType?: 'growthEvent' | 'submission.completed';
  skillIds?: string[];
  difficulty?: DifficultyLevel;
  language?: ProgrammingLanguage | string;
  departmentId?: string;
  batchId?: string;
  sectionId?: string;
  codeQualityScore?: number;
  contestScore?: number;
  assessmentScore?: number;
  courseCompletionRate?: number;
  consistencyStreakDays?: number;
  assignmentCompletedDelta?: number;
}

export interface BackgroundJobPayload<
  TData extends Record<string, unknown> = Record<string, unknown>,
> {
  type: BackgroundJobType;
  correlationId: string;
  data: TData;
}

export interface CertificatePdfJobPayload {
  certificateId: string;
  tenantId: string;
  userId: string;
  recipientName: string;
  title: string;
  verificationCode: string;
  issuedAt: string;
  expiresAt?: string;
  forceRegenerate?: boolean;
  correlationId: string;
  idempotencyKey: string;
}

export interface RosterImportRow {
  registerNo?: string;
  email: string;
  displayName: string;
  role: Role;
  department?: string;
  program?: string;
  academicYear?: string;
  campus?: string;
  batch?: string;
  section?: string;
}

export interface RosterImportJobPayload {
  importId: string;
  tenantId: string;
  actorId: string;
  actorRole?: Role;
  csvContent: string;
  fileName?: string;
  mimeType?: string;
  defaultRole?: Role;
  defaultBatchId?: string;
  defaultSectionId?: string;
  batchSize?: number;
  activeUsersLimit?: number;
  sendInvitationEmails: boolean;
  correlationId: string;
  idempotencyKey: string;
}

export type AnalyticsGranularity = 'daily' | 'monthly';

export interface AnalyticsAggregateJobPayload {
  tenantId: string;
  periodKey: string;
  granularity: AnalyticsGranularity;
  actorId?: string;
  correlationId: string;
  idempotencyKey: string;
}

export type UsageMeteringResourceType =
  | 'submissions'
  | 'aiRequests'
  | 'storageBytes'
  | 'activeUsers'
  | 'computeSeconds';

export type UsageMeteringThresholdPercent = 70 | 85 | 100;

export type UsageMeteringOperation = 'threshold-alert' | 'rollup-snapshot';

export interface UsageMeteringJobPayload {
  operation: UsageMeteringOperation;
  tenantId: string;
  periodKey: string;
  resourceType?: UsageMeteringResourceType;
  thresholdPercent?: UsageMeteringThresholdPercent;
  currentValue?: number;
  limitValue?: number;
  correlationId: string;
  idempotencyKey: string;
}

export interface EmailNotificationJobPayload {
  tenantId: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  templateKey?: string;
  correlationId: string;
  idempotencyKey: string;
}

export type BackgroundQueueName =
  | QueueName.CERTIFICATES_PDF
  | QueueName.ROSTER_IMPORTS
  | QueueName.ANALYTICS_AGGREGATES
  | QueueName.USAGE_METERING
  | QueueName.EMAIL_NOTIFICATIONS;

export interface BackgroundQueueJobPayloadMap {
  [QueueName.CERTIFICATES_PDF]: CertificatePdfJobPayload;
  [QueueName.ROSTER_IMPORTS]: RosterImportJobPayload;
  [QueueName.ANALYTICS_AGGREGATES]: AnalyticsAggregateJobPayload;
  [QueueName.USAGE_METERING]: UsageMeteringJobPayload;
  [QueueName.EMAIL_NOTIFICATIONS]: EmailNotificationJobPayload;
}
