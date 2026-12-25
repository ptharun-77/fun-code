import type {
  Problem,
  ProblemVersion,
  Submission,
  SubmissionStatus,
  Verdict,
} from '@fun-code/contracts';
import type { CreateSubmissionInput } from '@fun-code/validation';

export type WorkspaceTaskMode = 'PRACTICE' | 'ASSIGNMENT' | 'ASSESSMENT' | 'CONTEST';

export type PasteBucket = 'SMALL' | 'MEDIUM' | 'LARGE';

export interface LearningPasteSignal {
  bucket: PasteBucket;
  timestamp: string;
  problemId: string;
  taskMode: WorkspaceTaskMode;
}

export type DraftSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export type EditorThemeMode = 'dark' | 'light';

export interface RuntimeOption {
  languageId: string;
  displayName: string;
  version: string;
  memoryMb: number;
  timeoutMs: number;
  enabled: boolean;
  starterTemplate: string;
}

export interface SampleRunRequest {
  problemId: string;
  problemVersionId: string;
  languageId: string;
  sourceCode: string;
  stdin: string;
}

export interface SampleRunResult {
  status: SubmissionStatus;
  verdict?: Verdict;
  stdout?: string;
  stderr?: string;
  compileOutput?: string;
  executionTimeMs?: number;
  memoryUsedKb?: number;
  passedCount?: number;
  totalCount?: number;
}

export interface WorkspaceProblemBundle {
  problem: Problem;
  version: ProblemVersion;
  hints?: readonly string[];
}

export interface CreateSubmissionResponse {
  submission: Submission;
  jobId: string;
}

export type SubmitCodePayload = CreateSubmissionInput;
