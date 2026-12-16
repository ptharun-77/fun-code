import { BackgroundJobType, ProgrammingLanguage } from './enums.js';

export interface JudgeSubmissionJobPayload {
  submissionId: string;
  userId: string;
  problemId: string;
  language: ProgrammingLanguage;
  sourceCode: string;
  timeLimitMs: number;
  memoryLimitMb: number;
}

export interface BackgroundJobPayload<
  TData extends Record<string, unknown> = Record<string, unknown>,
> {
  type: BackgroundJobType;
  correlationId: string;
  data: TData;
}
