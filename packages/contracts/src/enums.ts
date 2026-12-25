export enum Role {
  SUPER_ADMIN = 'SUPER_ADMIN',
  PLATFORM_ADMIN = 'PLATFORM_ADMIN',
  COLLEGE_ADMIN = 'COLLEGE_ADMIN',
  COLLEGE_COORDINATOR = 'COLLEGE_COORDINATOR',
  MENTOR = 'MENTOR',
  CONTENT_REVIEWER = 'CONTENT_REVIEWER',
  CONTEST_MANAGER = 'CONTEST_MANAGER',
  STUDENT = 'STUDENT',
}

/** Alias retained for backward compatibility with T1 scaffolding. */
export { Role as UserRole };

export enum AccountStatus {
  INVITED = 'INVITED',
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  LOCKED = 'LOCKED',
  DELETED = 'DELETED',
}

export enum TenantStatus {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  ARCHIVED = 'ARCHIVED',
}

export enum SubmissionStatus {
  QUEUED = 'QUEUED',
  DISPATCHED = 'DISPATCHED',
  COMPILING = 'COMPILING',
  RUNNING = 'RUNNING',
  TESTING = 'TESTING',
  COMPLETED = 'COMPLETED',
}

export enum Verdict {
  ACCEPTED = 'ACCEPTED',
  WRONG_ANSWER = 'WRONG_ANSWER',
  COMPILE_ERROR = 'COMPILE_ERROR',
  RUNTIME_ERROR = 'RUNTIME_ERROR',
  TLE = 'TLE',
  MLE = 'MLE',
  OUTPUT_LIMIT = 'OUTPUT_LIMIT',
  SYSTEM_ERROR = 'SYSTEM_ERROR',
  CANCELLED = 'CANCELLED',
}

export enum ProgrammingLanguage {
  PYTHON = 'PYTHON',
  JAVASCRIPT = 'JAVASCRIPT',
  TYPESCRIPT = 'TYPESCRIPT',
  CPP = 'CPP',
  JAVA = 'JAVA',
  SQL = 'SQL',
}

export enum ProblemCompletionStatus {
  SOLVED = 'SOLVED',
  ATTEMPTED = 'ATTEMPTED',
  UNSOLVED = 'UNSOLVED',
}

export enum ProblemReviewAction {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
  REQUEST_CHANGES = 'REQUEST_CHANGES',
}

export enum AcademicEntityStatus {
  ACTIVE = 'ACTIVE',
  ARCHIVED = 'ARCHIVED',
}

export enum MentorAssignmentScope {
  STUDENT = 'STUDENT',
  SECTION = 'SECTION',
  BATCH = 'BATCH',
}

export enum DifficultyLevel {
  EASY = 'EASY',
  MEDIUM = 'MEDIUM',
  HARD = 'HARD',
}

export enum ProblemVisibility {
  PRIVATE = 'PRIVATE',
  TENANT = 'TENANT',
  PUBLIC = 'PUBLIC',
}

export enum ProblemStatus {
  DRAFT = 'DRAFT',
  IN_REVIEW = 'IN_REVIEW',
  PUBLISHED = 'PUBLISHED',
  ARCHIVED = 'ARCHIVED',
}

export enum AssignmentStatus {
  DRAFT = 'DRAFT',
  PUBLISHED = 'PUBLISHED',
  CLOSED = 'CLOSED',
}

export enum AssessmentType {
  QUIZ = 'QUIZ',
  EXAM = 'EXAM',
  PRACTICE = 'PRACTICE',
}

export enum ContestStatus {
  UPCOMING = 'UPCOMING',
  ACTIVE = 'ACTIVE',
  ENDED = 'ENDED',
  CANCELLED = 'CANCELLED',
}

export enum AiMessageRole {
  USER = 'USER',
  ASSISTANT = 'ASSISTANT',
  SYSTEM = 'SYSTEM',
}

export enum CheckerType {
  EXACT = 'EXACT',
  WHITESPACE = 'WHITESPACE',
  FLOAT = 'FLOAT',
  SQL_READONLY = 'SQL_READONLY',
}

export enum QueueName {
  JUDGE_SUBMISSIONS = 'judge-submissions',
  JUDGE_RUN = 'judge-run',
  JUDGE_SUBMIT = 'judge-submit',
  GROWTH_EVENTS = 'growthEvents',
  BACKGROUND_JOBS = 'background-jobs',
  CERTIFICATES_PDF = 'certificates-pdf',
  ROSTER_IMPORTS = 'roster-imports',
  ANALYTICS_AGGREGATES = 'analytics-aggregates',
  USAGE_METERING = 'usage-metering',
  EMAIL_NOTIFICATIONS = 'email-notifications',
}

export enum BackgroundJobType {
  GENERATE_CERTIFICATE = 'GENERATE_CERTIFICATE',
  IMPORT_CSV = 'IMPORT_CSV',
  SEND_EMAIL = 'SEND_EMAIL',
  AGGREGATE_ANALYTICS = 'AGGREGATE_ANALYTICS',
  METER_USAGE = 'METER_USAGE',
}
