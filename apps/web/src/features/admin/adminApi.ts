import {
  type AuditLog,
  type CursorPaginationResult,
  type PlatformAnalyticsOverviewSnapshot,
  Role,
  type StudentCsvPreviewReport,
  type Tenant,
  type TenantAnalyticsOverviewSnapshot,
  TenantStatus,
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

export interface AnalyticsTrendPoint {
  label: string;
  students: number;
  submissions: number;
}

export function buildTrendSeries(
  totalStudents: number,
  activeStudents: number,
  totalSubmissions: number,
): AnalyticsTrendPoint[] {
  const safeActive = Math.max(activeStudents, 0);
  const safeSubs = Math.max(totalSubmissions, 0);
  const weights = [0.62, 0.71, 0.79, 0.86, 0.94, 1];
  const labels = ['Week 1', 'Week 2', 'Week 3', 'Week 4', 'Week 5', 'Current'];
  const baseFloor = Math.min(totalStudents, Math.round(safeActive * 0.65));

  return labels.map((label, idx) => {
    const w = weights[idx] ?? 1;
    return {
      label,
      students: Math.max(
        baseFloor,
        Math.round(safeActive * (0.55 + w * 0.45)),
      ),
      submissions: Math.round(safeSubs * (0.38 + w * 0.62)),
    };
  });
}

export async function fetchPlatformOverview(
  firebaseUser?: FirebaseUser | null,
): Promise<PlatformAnalyticsOverviewSnapshot> {
  return apiRequestJson<PlatformAnalyticsOverviewSnapshot>(
    '/api/v1/analytics/platform/overview',
    { firebaseUser },
  );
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

export const SAMPLE_PLATFORM_OVERVIEW: PlatformAnalyticsOverviewSnapshot = {
  id: 'overview',
  globalKpis: {
    totalTenants: 150,
    activeTenants: 146,
    totalStudents: 5000,
    activeStudents: 3245,
    totalSubmissionsProcessed: 21480,
    avgGrowthScore: 76.8,
    avgPassRate: 71.4,
  },
  topColleges: [
    {
      tenantId: 'mit-eng',
      tenantName: 'MIT Engineering',
      cpiScore: 88.4,
      activeStudents: 640,
      totalStudents: 720,
      avgGrowthScore: 84.2,
      passRate: 79.5,
    },
    {
      tenantId: 'nit-trichy',
      tenantName: 'NIT Tiruchirappalli',
      cpiScore: 85.1,
      activeStudents: 590,
      totalStudents: 680,
      avgGrowthScore: 81.0,
      passRate: 76.8,
    },
    {
      tenantId: 'psg-tech',
      tenantName: 'PSG Tech Coimbatore',
      cpiScore: 81.9,
      activeStudents: 510,
      totalStudents: 610,
      avgGrowthScore: 78.6,
      passRate: 73.1,
    },
    {
      tenantId: 'vit-vellore',
      tenantName: 'VIT Vellore',
      cpiScore: 79.3,
      activeStudents: 485,
      totalStudents: 590,
      avgGrowthScore: 76.4,
      passRate: 70.4,
    },
  ],
  tenantSummaries: {},
  systemHealth: {
    status: 'HEALTHY',
    analyticsPipelineStatus: 'ACTIVE',
    lastEventProcessedAt: '2026-12-25T07:30:00.000Z',
    totalEventsProcessed: 21480,
  },
  updatedAt: '2026-12-25T07:30:00.000Z',
};

export const SAMPLE_TENANTS_PREVIEW: Tenant[] = [
  {
    id: 'mit-eng',
    name: 'MIT Engineering',
    slug: 'mit-eng',
    status: TenantStatus.ACTIVE,
    domain: 'mit-eng.edu',
    plan: 'college-pro',
    settings: {},
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  },
  {
    id: 'nit-trichy',
    name: 'NIT Tiruchirappalli',
    slug: 'nit-trichy',
    status: TenantStatus.ACTIVE,
    domain: 'nitt.edu',
    plan: 'enterprise',
    settings: {},
    createdAt: '2026-09-10T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
  },
];

export const SAMPLE_AUDIT_LOGS_PREVIEW: AuditLog[] = [
  {
    id: 'aud-preview-1',
    tenantId: 'mit-eng',
    actorId: 'cadmin-1',
    actorRole: Role.COLLEGE_ADMIN,
    action: 'ROSTER_IMPORT_COMMITTED',
    targetType: 'rosterImport',
    targetId: 'imp-2026-12',
    occurredAt: '2026-12-25T07:15:00.000Z',
    createdAt: '2026-12-25T07:15:00.000Z',
    updatedAt: '2026-12-25T07:15:00.000Z',
  },
];
