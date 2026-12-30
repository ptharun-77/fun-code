import type { CursorPaginationResult, Submission } from '@fun-code/contracts';
import { getWebEnv } from '../../lib/env';

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: { message?: string }; message?: string }
    | T
    | null;

  if (!response.ok) {
    const message =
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
    throw new Error(message);
  }

  if (
    payload &&
    typeof payload === 'object' &&
    'data' in payload &&
    payload.data !== undefined
  ) {
    return payload.data;
  }

  return payload as T;
}

export async function fetchStudentSubmissions(
  idToken: string,
  tenantId: string,
  signal?: AbortSignal,
): Promise<Submission[]> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(`${apiBaseUrl}/api/v1/submissions?limit=100`, {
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

  return Array.isArray(result) ? result : result.items;
}

export async function revokeUserSessions(
  idToken: string,
): Promise<{ revoked: boolean }> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(`${apiBaseUrl}/api/v1/auth/revoke-sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
    },
  });

  return parseJsonOrThrow<{ revoked: boolean }>(response);
}

export async function updateUserSettings(
  idToken: string,
  tenantId: string | undefined,
  body: Record<string, unknown>,
): Promise<unknown> {
  const { apiBaseUrl } = getWebEnv();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (tenantId) {
    headers['x-tenant-id'] = tenantId;
  }
  const response = await fetch(`${apiBaseUrl}/api/v1/me`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  });
  return parseJsonOrThrow(response);
}

export interface BackendNotificationPreferences {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  contestUpdates: boolean;
  assignmentReminders: boolean;
  certificateIssued: boolean;
}

export async function fetchNotificationPreferences(
  idToken: string,
  tenantId: string,
): Promise<BackendNotificationPreferences> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(`${apiBaseUrl}/api/v1/notifications/preferences`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'x-tenant-id': tenantId,
      Accept: 'application/json',
    },
  });
  return parseJsonOrThrow<BackendNotificationPreferences>(response);
}

export async function updateNotificationPreferences(
  idToken: string,
  tenantId: string,
  prefs: BackendNotificationPreferences,
): Promise<unknown> {
  const { apiBaseUrl } = getWebEnv();
  const response = await fetch(`${apiBaseUrl}/api/v1/notifications/preferences`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'x-tenant-id': tenantId,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(prefs),
  });
  return parseJsonOrThrow(response);
}
