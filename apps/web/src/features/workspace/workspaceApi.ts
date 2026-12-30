import type {
  CursorPaginationResult,
  Problem,
  Submission,
} from '@fun-code/contracts';
import { getWebEnv } from '../../lib/env';
import type {
  CreateSubmissionResponse,
  RuntimeOption,
  SampleRunRequest,
  SampleRunResult,
  SubmitCodePayload,
  WorkspaceProblemBundle,
} from './types';

function createIdempotencyKey(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `fc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: { message?: string }; message?: string }
    | T
    | null;

  if (!response.ok) {
    const errorMessage =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      payload.error &&
      typeof payload.error === 'object' &&
      'message' in payload.error &&
      typeof payload.error.message === 'string'
        ? payload.error.message
        : payload &&
            typeof payload === 'object' &&
            'message' in payload &&
            typeof payload.message === 'string'
          ? payload.message
          : `Request failed with status ${response.status}`;
    throw new Error(errorMessage);
  }

  if (payload && typeof payload === 'object' && 'data' in payload && payload.data !== undefined) {
    return payload.data;
  }

  return payload as T;
}

export async function fetchWorkspaceRuntimes(
  idToken: string,
  signal?: AbortSignal,
): Promise<RuntimeOption[]> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(`${apiBaseUrl}/api/v1/runtimes`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
    },
    signal,
  });

  const runtimes = await parseJsonOrThrow<RuntimeOption[]>(response);
  return Array.isArray(runtimes) ? runtimes.filter((r) => r.enabled) : [];
}

export async function fetchWorkspaceSubmissions(
  idToken: string,
  tenantId: string,
  problemId?: string,
  signal?: AbortSignal,
): Promise<Submission[]> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(`${apiBaseUrl}/api/v1/submissions?limit=20`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'x-tenant-id': tenantId,
      Accept: 'application/json',
    },
    signal,
  });

  const result = await parseJsonOrThrow<
    CursorPaginationResult<Submission> | Submission[]
  >(response);

  const items = Array.isArray(result) ? result : result.items;
  return problemId ? items.filter((item) => item.problemId === problemId) : items;
}

export async function fetchWorkspaceProblems(
  idToken: string,
  tenantId?: string,
  signal?: AbortSignal,
): Promise<Problem[]> {
  const { apiBaseUrl } = getWebEnv();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    Accept: 'application/json',
  };
  if (tenantId) {
    headers['x-tenant-id'] = tenantId;
  }
  const response = await fetch(`${apiBaseUrl}/api/v1/problems`, {
    method: 'GET',
    headers,
    signal,
  });
  const result = await parseJsonOrThrow<{ items: Problem[] } | Problem[]>(
    response,
  );
  return Array.isArray(result) ? result : result.items;
}

export async function fetchWorkspaceProblemBundle(
  idToken: string,
  slugOrId: string,
  tenantId?: string,
  signal?: AbortSignal,
): Promise<WorkspaceProblemBundle> {
  const { apiBaseUrl } = getWebEnv();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    Accept: 'application/json',
  };
  if (tenantId) {
    headers['x-tenant-id'] = tenantId;
  }
  const response = await fetch(
    `${apiBaseUrl}/api/v1/problems/${encodeURIComponent(slugOrId)}`,
    {
      method: 'GET',
      headers,
      signal,
    },
  );
  return parseJsonOrThrow<WorkspaceProblemBundle>(response);
}

export async function runWorkspaceSampleViaSubmit(
  idToken: string,
  tenantId: string,
  request: SampleRunRequest,
): Promise<SampleRunResult> {
  const created = await submitWorkspaceCode(idToken, tenantId, {
    problemId: request.problemId,
    problemVersionId: request.problemVersionId,
    languageId: request.languageId,
    sourceCode: request.sourceCode,
  });
  return {
    status: created.submission.status,
    verdict: created.submission.verdict,
    compileOutput: created.submission.compileOutput,
    executionTimeMs: created.submission.executionTimeMs,
    memoryUsedKb: created.submission.memoryUsedKb,
    passedCount: created.submission.passedTestCount,
    totalCount: created.submission.totalTestCount,
  };
}

export async function submitWorkspaceCode(
  idToken: string,
  tenantId: string,
  payload: SubmitCodePayload,
): Promise<CreateSubmissionResponse> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(`${apiBaseUrl}/api/v1/submissions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'x-tenant-id': tenantId,
      'Idempotency-Key': createIdempotencyKey(),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  return parseJsonOrThrow<CreateSubmissionResponse>(response);
}

export async function retryWorkspaceSubmission(
  idToken: string,
  tenantId: string,
  submissionId: string,
): Promise<CreateSubmissionResponse> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(
    `${apiBaseUrl}/api/v1/submissions/${encodeURIComponent(submissionId)}/retry`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'x-tenant-id': tenantId,
        'Idempotency-Key': createIdempotencyKey(),
        Accept: 'application/json',
      },
    },
  );

  return parseJsonOrThrow<CreateSubmissionResponse>(response);
}
