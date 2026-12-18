import { BackgroundJobType, ProgrammingLanguage, Verdict } from './enums.js';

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
}

export interface BackgroundJobPayload<
  TData extends Record<string, unknown> = Record<string, unknown>,
> {
  type: BackgroundJobType;
  correlationId: string;
  data: TData;
}
