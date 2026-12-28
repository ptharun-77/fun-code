import {
  type AuditLog,
  type CursorPaginationResult,
  type PlatformAnalyticsOverviewSnapshot,
  type StudentCsvPreviewReport,
  type Tenant,
  type TenantAnalyticsOverviewSnapshot,
  type TenantStatus,
  type TenantUsage,
} from '@fun-code/contracts';
import type { User as FirebaseUser } from 'firebase/auth';
import { apiRequestJson, apiRequestText } from '../../lib/apiClient';

export interface StudentImportCommitResult {
  importId: string;
  jobId: string;
  tenantId: string;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  totalRows: number;
  idempotencyKey: string;
}

export interface TenantQuotaSnapshot {
  tenantId: string;
  periodKey: string;
  plan: string;
  usage: TenantUsage;
  quotas: {
    submissions: number;
    aiRequests: number;
    storageBytes: number;
    activeUsers: number;
    computeSeconds: number;
  };
  utilizationPercent: {
    submissions: number;
    aiRequests: number;
    storageBytes: number;
    activeUsers: number;
    computeSeconds: number;
  };
}

export async function fetchPlatformOverview(
  firebaseUser?: FirebaseUser | null,
): Promise<PlatformAnalyticsOverviewSnapshot> {
  return apiRequestJson<PlatformAnalyticsOverviewSnapshot>(
    '/api/v1/analytics/platform/overview',
    { firebaseUser },
  );
}

export async function exportPlatformOverviewCsv(
  firebaseUser?: FirebaseUser | null,
): Promise<string> {
  return apiRequestText('/api/v1/analytics/platform/export?format=csv', {
    firebaseUser,
  });
}

export async function fetchTenantOverview(
  tenantId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<TenantAnalyticsOverviewSnapshot> {
  return apiRequestJson<TenantAnalyticsOverviewSnapshot>(
    `/api/v1/analytics/tenants/${encodeURIComponent(tenantId)}/overview`,
    { tenantId, firebaseUser },
  );
}

export async function exportTenantOverviewCsv(
  tenantId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<string> {
  return apiRequestText(
    `/api/v1/analytics/tenants/${encodeURIComponent(tenantId)}/export?format=csv`,
    { tenantId, firebaseUser },
  );
}

export async function listTenants(
  params: { cursor?: string; limit?: number } = {},
  firebaseUser?: FirebaseUser | null,
): Promise<CursorPaginationResult<Tenant>> {
  const search = new URLSearchParams();
  if (params.cursor) {
    search.set('cursor', params.cursor);
  }
  if (params.limit) {
    search.set('limit', String(params.limit));
  }
  const qs = search.toString();
  return apiRequestJson<CursorPaginationResult<Tenant>>(
    `/api/v1/tenants${qs ? `?${qs}` : ''}`,
    { firebaseUser },
  );
}

export async function createTenant(
  input: {
    name: string;
    slug: string;
    domain?: string;
    plan: string;
  },
  idempotencyKey: string,
  firebaseUser?: FirebaseUser | null,
): Promise<Tenant> {
  return apiRequestJson<Tenant>('/api/v1/tenants', {
    method: 'POST',
    body: {
      name: input.name,
      slug: input.slug,
      ...(input.domain ? { domain: input.domain } : {}),
      plan: input.plan,
      settings: {},
    },
    idempotencyKey,
    firebaseUser,
  });
}

export async function updateTenantStatus(
  tenantId: string,
  input: { status: TenantStatus; reason: string },
  idempotencyKey: string,
  firebaseUser?: FirebaseUser | null,
): Promise<Tenant> {
  return apiRequestJson<Tenant>(
    `/api/v1/tenants/${encodeURIComponent(tenantId)}/status`,
    {
      method: 'POST',
      body: input,
      idempotencyKey,
      firebaseUser,
    },
  );
}

export async function fetchTenantUsage(
  tenantId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<TenantQuotaSnapshot> {
  return apiRequestJson<TenantQuotaSnapshot>(
    `/api/v1/tenants/${encodeURIComponent(tenantId)}/usage`,
    { tenantId, firebaseUser },
  );
}

export async function previewRosterCsv(
  tenantId: string,
  file: File,
  options: {
    defaultBatchId?: string;
    defaultSectionId?: string;
    sendInvitationEmails: boolean;
  },
  firebaseUser?: FirebaseUser | null,
): Promise<StudentCsvPreviewReport> {
  const form = new FormData();
  form.append('file', file);
  form.append(
    'sendInvitationEmails',
    options.sendInvitationEmails ? 'true' : 'false',
  );
  if (options.defaultBatchId?.trim()) {
    form.append('defaultBatchId', options.defaultBatchId.trim());
  }
  if (options.defaultSectionId?.trim()) {
    form.append('defaultSectionId', options.defaultSectionId.trim());
  }

  return apiRequestJson<StudentCsvPreviewReport>(
    `/api/v1/tenants/${encodeURIComponent(tenantId)}/imports/students/preview`,
    {
      method: 'POST',
      body: form,
      tenantId,
      firebaseUser,
    },
  );
}

export async function commitRosterCsv(
  tenantId: string,
  file: File,
  options: {
    defaultBatchId?: string;
    defaultSectionId?: string;
    sendInvitationEmails: boolean;
  },
  idempotencyKey: string,
  firebaseUser?: FirebaseUser | null,
): Promise<StudentImportCommitResult> {
  const form = new FormData();
  form.append('file', file);
  form.append(
    'sendInvitationEmails',
    options.sendInvitationEmails ? 'true' : 'false',
  );
  if (options.defaultBatchId?.trim()) {
    form.append('defaultBatchId', options.defaultBatchId.trim());
  }
  if (options.defaultSectionId?.trim()) {
    form.append('defaultSectionId', options.defaultSectionId.trim());
  }

  return apiRequestJson<StudentImportCommitResult>(
    `/api/v1/tenants/${encodeURIComponent(tenantId)}/imports/students/commit`,
    {
      method: 'POST',
      body: form,
      tenantId,
      idempotencyKey,
      firebaseUser,
    },
  );
}

export async function fetchImportJobStatus(
  tenantId: string,
  importId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<Record<string, unknown>> {
  return apiRequestJson<Record<string, unknown>>(
    `/api/v1/tenants/${encodeURIComponent(tenantId)}/imports/${encodeURIComponent(importId)}`,
    { tenantId, firebaseUser },
  );
}

export async function listAuditLogs(
  params: {
    tenantId?: string;
    cursor?: string;
    limit?: number;
  },
  firebaseUser?: FirebaseUser | null,
): Promise<CursorPaginationResult<AuditLog>> {
  const search = new URLSearchParams();
  if (params.tenantId) {
    search.set('tenantId', params.tenantId);
  }
  if (params.cursor) {
    search.set('cursor', params.cursor);
  }
  if (params.limit) {
    search.set('limit', String(params.limit));
  }
  const qs = search.toString();
  return apiRequestJson<CursorPaginationResult<AuditLog>>(
    `/api/v1/audit-logs${qs ? `?${qs}` : ''}`,
    { tenantId: params.tenantId, firebaseUser },
  );
}
