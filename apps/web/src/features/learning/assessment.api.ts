import { getWebEnv } from '../../lib/env';

export interface ServerAssessmentAttempt {
  id: string;
  assessmentId: string;
  tenantId: string;
  uid: string;
  frozenVersion: number;
  startedAt: string;
  expiresAt: string;
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'EXPIRED';
  answers: Record<string, unknown>;
  objectiveScore: number;
  objectiveMaxScore: number;
  manualReviewQueued: boolean;
  submittedAt?: string;
}

export interface StartAttemptResponse {
  attempt: ServerAssessmentAttempt;
  policyNotice: {
    durationMinutes: number;
    aiPolicy: string;
    integritySignalsEnabled: string[];
  };
}

function buildHeaders(accessToken: string, tenantId: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
    'x-tenant-id': tenantId,
  };
}

export async function startAssessmentAttempt(params: {
  assessmentId: string;
  accessToken: string;
  tenantId: string;
}): Promise<StartAttemptResponse> {
  const res = await fetch(
    `${getWebEnv().apiBaseUrl}/api/v1/assessments/${encodeURIComponent(params.assessmentId)}/attempts`,
    {
      method: 'POST',
      headers: buildHeaders(params.accessToken, params.tenantId),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to start assessment attempt (HTTP ${res.status}).`);
  }
  return (await res.json()) as StartAttemptResponse;
}

export async function autosaveAssessmentAttempt(params: {
  attemptId: string;
  answers: Record<string, unknown>;
  accessToken: string;
  tenantId: string;
}): Promise<ServerAssessmentAttempt> {
  const res = await fetch(
    `${getWebEnv().apiBaseUrl}/api/v1/assessment-attempts/${encodeURIComponent(params.attemptId)}/autosave`,
    {
      method: 'PATCH',
      headers: buildHeaders(params.accessToken, params.tenantId),
      body: JSON.stringify({ answers: params.answers }),
    },
  );
  if (!res.ok) {
    throw new Error(`Autosave failed (HTTP ${res.status}).`);
  }
  return (await res.json()) as ServerAssessmentAttempt;
}

export async function fetchAssessmentAttempt(params: {
  attemptId: string;
  accessToken: string;
  tenantId: string;
}): Promise<ServerAssessmentAttempt> {
  const res = await fetch(
    `${getWebEnv().apiBaseUrl}/api/v1/assessment-attempts/${encodeURIComponent(params.attemptId)}`,
    {
      method: 'GET',
      headers: buildHeaders(params.accessToken, params.tenantId),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch attempt (HTTP ${res.status}).`);
  }
  return (await res.json()) as ServerAssessmentAttempt;
}

export async function submitAssessmentAttempt(params: {
  attemptId: string;
  accessToken: string;
  tenantId: string;
}): Promise<ServerAssessmentAttempt> {
  const res = await fetch(
    `${getWebEnv().apiBaseUrl}/api/v1/assessment-attempts/${encodeURIComponent(params.attemptId)}/submit`,
    {
      method: 'POST',
      headers: buildHeaders(params.accessToken, params.tenantId),
    },
  );
  if (!res.ok) {
    throw new Error(`Submission failed (HTTP ${res.status}).`);
  }
  return (await res.json()) as ServerAssessmentAttempt;
}
