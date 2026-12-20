import type {
  DifficultyLevel,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVisibility,
  SampleTestCase,
  TestCaseDefinition,
  TestSuite,
} from '@fun-code/contracts';
import { getWebEnv } from '../../lib/env';
import type {
  CheckerModeValue,
  CmsProblemDetailResponse,
  CmsProblemListResponse,
} from './types';

export interface ListCmsProblemsParams {
  cursor?: string;
  limit?: number;
  difficulty?: DifficultyLevel | '';
  topic?: string;
  status?: ProblemStatus | '';
  search?: string;
}

export interface UpsertProblemPayload {
  problemNumber?: number;
  slug: string;
  title: string;
  difficulty: DifficultyLevel;
  visibility: ProblemVisibility;
  status?: ProblemStatus;
  tags: string[];
  skills: string[];
  isPublic?: boolean;
  version?: {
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
      type: CheckerModeValue;
      floatTolerance?: number;
      sqlSchema?: string;
      sqlSeed?: string;
    };
  };
}

export class ProblemsApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ProblemsApiError';
  }
}

function buildHeaders(token: string, tenantId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (tenantId) {
    headers['x-tenant-id'] = tenantId;
  }
  return headers;
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (response.ok) {
    return (await response.json()) as T;
  }

  let message = `Request failed (${response.status})`;
  let code: string | undefined;
  try {
    const body = (await response.json()) as {
      message?: string;
      code?: string;
    };
    if (typeof body.message === 'string') {
      message = body.message;
    }
    if (typeof body.code === 'string') {
      code = body.code;
    }
  } catch {
    // Ignore non-JSON error responses
  }

  throw new ProblemsApiError(message, response.status, code);
}

export async function fetchCmsProblems(
  token: string,
  params: ListCmsProblemsParams,
  tenantId?: string,
): Promise<CmsProblemListResponse> {
  const { apiBaseUrl } = getWebEnv();
  const qs = new URLSearchParams();
  qs.set('limit', String(params.limit ?? 50));
  if (params.cursor) qs.set('cursor', params.cursor);
  if (params.difficulty) qs.set('difficulty', params.difficulty);
  if (params.topic) qs.set('topic', params.topic);
  if (params.status) qs.set('status', params.status);
  if (params.search?.trim()) qs.set('search', params.search.trim());

  const res = await fetch(`${apiBaseUrl}/api/v1/problems/cms?${qs.toString()}`, {
    method: 'GET',
    headers: buildHeaders(token, tenantId),
  });
  return handleResponse<CmsProblemListResponse>(res);
}

export async function fetchCmsProblemDetail(
  token: string,
  problemId: string,
  tenantId?: string,
): Promise<CmsProblemDetailResponse> {
  const { apiBaseUrl } = getWebEnv();
  const res = await fetch(
    `${apiBaseUrl}/api/v1/problems/${encodeURIComponent(problemId)}/cms`,
    {
      method: 'GET',
      headers: buildHeaders(token, tenantId),
    },
  );
  return handleResponse<CmsProblemDetailResponse>(res);
}

export async function fetchProblemTestSuite(
  token: string,
  problemId: string,
  versionId?: string,
  tenantId?: string,
): Promise<TestSuite | null> {
  const { apiBaseUrl } = getWebEnv();
  const qs = versionId ? `?versionId=${encodeURIComponent(versionId)}` : '';
  const res = await fetch(
    `${apiBaseUrl}/api/v1/problems/${encodeURIComponent(problemId)}/test-suites${qs}`,
    {
      method: 'GET',
      headers: buildHeaders(token, tenantId),
    },
  );
  return handleResponse<TestSuite | null>(res);
}

export async function createCmsProblem(
  token: string,
  payload: UpsertProblemPayload,
  tenantId?: string,
): Promise<CmsProblemDetailResponse> {
  const { apiBaseUrl } = getWebEnv();
  const res = await fetch(`${apiBaseUrl}/api/v1/problems`, {
    method: 'POST',
    headers: buildHeaders(token, tenantId),
    body: JSON.stringify(payload),
  });
  return handleResponse<CmsProblemDetailResponse>(res);
}

export async function updateCmsProblem(
  token: string,
  problemId: string,
  payload: Partial<UpsertProblemPayload>,
  tenantId?: string,
): Promise<CmsProblemDetailResponse> {
  const { apiBaseUrl } = getWebEnv();
  const res = await fetch(
    `${apiBaseUrl}/api/v1/problems/${encodeURIComponent(problemId)}`,
    {
      method: 'PATCH',
      headers: buildHeaders(token, tenantId),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse<CmsProblemDetailResponse>(res);
}

export async function reviewCmsProblem(
  token: string,
  problemId: string,
  payload: {
    action: ProblemReviewAction;
    reason?: string;
    versionId?: string;
  },
  tenantId?: string,
): Promise<CmsProblemDetailResponse> {
  const { apiBaseUrl } = getWebEnv();
  const res = await fetch(
    `${apiBaseUrl}/api/v1/problems/${encodeURIComponent(problemId)}/review`,
    {
      method: 'POST',
      headers: buildHeaders(token, tenantId),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse<CmsProblemDetailResponse>(res);
}

export async function upsertProblemTestSuite(
  token: string,
  problemId: string,
  payload: {
    problemVersionId?: string;
    testCases: TestCaseDefinition[];
    privateEditorialMarkdown?: string;
  },
  tenantId?: string,
): Promise<TestSuite> {
  const { apiBaseUrl } = getWebEnv();
  const res = await fetch(
    `${apiBaseUrl}/api/v1/problems/${encodeURIComponent(problemId)}/test-suites`,
    {
      method: 'PUT',
      headers: buildHeaders(token, tenantId),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse<TestSuite>(res);
}

export async function deleteCmsProblem(
  token: string,
  problemId: string,
  tenantId?: string,
): Promise<{ id: string; deleted: boolean }> {
  const { apiBaseUrl } = getWebEnv();
  const res = await fetch(
    `${apiBaseUrl}/api/v1/problems/${encodeURIComponent(problemId)}`,
    {
      method: 'DELETE',
      headers: buildHeaders(token, tenantId),
    },
  );
  return handleResponse<{ id: string; deleted: boolean }>(res);
}
