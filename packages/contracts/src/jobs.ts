import { BackgroundJobType, ProgrammingLanguage } from './enums.js';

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
}

export interface BackgroundJobPayload<
  TData extends Record<string, unknown> = Record<string, unknown>,
> {
  type: BackgroundJobType;
  correlationId: string;
  data: TData;
}
