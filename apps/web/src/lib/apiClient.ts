import {
  AccountStatus,
  type Membership,
  Role,
  type User,
} from '@fun-code/contracts';
import type { User as FirebaseUser } from 'firebase/auth';
import { getWebEnv } from './env';

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  tenantId?: string | null;
  idempotencyKey?: string;
  firebaseUser?: FirebaseUser | null;
  signal?: AbortSignal;
}

export function isGlobalAdminRole(user: User | null): boolean {
  return (
    user?.globalRole === Role.SUPER_ADMIN ||
    user?.globalRole === Role.PLATFORM_ADMIN
  );
}

export function resolveActiveTenantId(
  user: User | null,
  memberships: readonly Membership[],
  preferredTenantId?: string | null,
): string | null {
  if (preferredTenantId && preferredTenantId.trim().length > 0) {
    return preferredTenantId.trim();
  }
  if (user?.defaultTenantId && user.defaultTenantId.trim().length > 0) {
    return user.defaultTenantId;
  }
  const activeMembership = memberships.find(
    (m) => m.status === AccountStatus.ACTIVE,
  );
  return activeMembership?.tenantId ?? memberships[0]?.tenantId ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  const defaultCode = `HTTP_${response.status}`;
  let message = response.statusText || 'Request failed';
  let code = defaultCode;
  let details: Record<string, unknown> | undefined;

  try {
    const raw: unknown = await response.json();
    if (isRecord(raw)) {
      const errorObj = isRecord(raw['error']) ? raw['error'] : raw;
      if (typeof errorObj['code'] === 'string') {
        code = errorObj['code'];
      }
      if (typeof errorObj['message'] === 'string') {
        message = errorObj['message'];
      } else if (Array.isArray(errorObj['message'])) {
        message = errorObj['message'].map(String).join('; ');
      }
      if (isRecord(errorObj['details'])) {
        details = errorObj['details'];
      }
    }
  } catch {
    // Non-JSON error body
  }

  return new ApiClientError(message, response.status, code, details);
}

function unwrapDataEnvelope(raw: unknown): unknown {
  if (
    isRecord(raw) &&
    raw['success'] === true &&
    Object.prototype.hasOwnProperty.call(raw, 'data')
  ) {
    return raw['data'];
  }
  return raw;
}

async function executeApiFetch(
  path: string,
  options: ApiRequestOptions = {},
): Promise<Response> {
  const { apiBaseUrl } = getWebEnv();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${apiBaseUrl}${normalizedPath}`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  };

  if (options.firebaseUser) {
    const token = await options.firebaseUser.getIdToken();
    headers['Authorization'] = `Bearer ${token}`;
  }

  if (options.tenantId && options.tenantId.trim().length > 0) {
    headers['x-tenant-id'] = options.tenantId.trim();
  }

  if (options.idempotencyKey && options.idempotencyKey.trim().length > 0) {
    headers['Idempotency-Key'] = options.idempotencyKey.trim();
  }

  let bodyInit: BodyInit | undefined;
  if (options.body instanceof FormData) {
    bodyInit = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyInit = JSON.stringify(options.body);
  }

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: bodyInit,
    signal: options.signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return response;
}

export async function apiRequestJson<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const response = await executeApiFetch(path, options);
  const raw: unknown = await response.json();
  return unwrapDataEnvelope(raw) as T;
}

export async function apiRequestText(
  path: string,
  options: ApiRequestOptions = {},
): Promise<string> {
  const response = await executeApiFetch(path, {
    ...options,
    headers: {
      Accept: 'text/csv, text/plain, */*',
      ...options.headers,
    },
  });
  return response.text();
}
