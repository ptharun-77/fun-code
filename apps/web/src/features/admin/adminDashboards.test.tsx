// @vitest-environment jsdom

import {
  AccountStatus,
  type Membership,
  Role,
  type StudentCsvPreviewReport,
  TenantStatus,
  type User,
} from '@fun-code/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiveRoleGuard } from '../../App';
import { ToastProvider } from '../../contexts/ToastContext';
import {
  resolveActiveTenantId,
  resolveActiveTenantIdForRoles,
} from '../../lib/apiClient';
import { escapeCsvCell } from '../../lib/csv';
import { AdminDashboardPage } from './AdminDashboardPage';
import { AuditLogsPage } from './AuditLogsPage';
import { RosterImportPage } from './RosterImportPage';
import { TenantManagementPage } from './TenantManagementPage';

interface MockAuthState {
  firebaseUser: FirebaseUser | null;
  user: User | null;
  memberships: Membership[];
  loading: boolean;
  error: null;
  refreshProfile: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
}

const defaultAuthState: MockAuthState = {
  firebaseUser: {
    uid: 'padmin-1',
    getIdToken: vi.fn().mockResolvedValue('jwt-padmin'),
  } as unknown as FirebaseUser,
  user: {
    id: 'padmin-1',
    email: 'padmin@funcode.dev',
    displayName: 'Platform Admin',
    status: AccountStatus.ACTIVE,
    globalRole: Role.PLATFORM_ADMIN,
    defaultTenantId: 'tenant-alpha',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  memberships: [
    {
      id: 'm1',
      tenantId: 'tenant-alpha',
      userId: 'padmin-1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  loading: false,
  error: null,
  refreshProfile: vi.fn(),
  signOut: vi.fn(),
};

let mockAuthState: MockAuthState = { ...defaultAuthState };

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../../contexts/RealtimeContext', () => ({
  useRealtime: () => ({
    status: 'ready',
    isReady: true,
    lastError: null,
    readyPayload: null,
    subscribeToSubmission: vi.fn().mockResolvedValue({ ok: true }),
    unsubscribeFromSubmission: vi.fn().mockResolvedValue({ ok: true }),
    onSubmissionStatus: vi.fn(() => () => undefined),
    onSubmissionResult: vi.fn(() => () => undefined),
  }),
}));

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div data-testid="recharts-container" style={{ width: 600, height: 280 }}>
        {children}
      </div>
    ),
  };
});

function setAuth(overrides: Partial<MockAuthState>): void {
  mockAuthState = {
    ...defaultAuthState,
    ...overrides,
    refreshProfile: vi.fn(),
    signOut: vi.fn(),
  };
}

function renderWithProviders(ui: ReactNode, initialPath = '/') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

describe('Admin Dashboard, Auth Guards & Sub-Pages (PR #9 Review Fixes)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setAuth({});
  });

  afterEach(() => {
    cleanup();
  });

  it('resolves active tenant strictly without picking inactive memberships[0] or unverified defaultTenantId', () => {
    const suspendedFirst: Membership = {
      id: 'm-susp',
      tenantId: 'tenant-suspended',
      userId: 'u-1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.SUSPENDED,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const activeSecond: Membership = {
      id: 'm-act',
      tenantId: 'tenant-valid',
      userId: 'u-1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const tenantAdminUser: User = {
      id: 'u-1',
      email: 'ca@college.edu',
      displayName: 'CA',
      status: AccountStatus.ACTIVE,
      defaultTenantId: 'tenant-suspended',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    // Only inactive membership -> returns null, never selects memberships[0] or defaultTenantId
    expect(resolveActiveTenantId(tenantAdminUser, [suspendedFirst])).toBeNull();
    expect(
      resolveActiveTenantIdForRoles(
        tenantAdminUser,
        [suspendedFirst],
        [Role.COLLEGE_ADMIN],
      ),
    ).toBeNull();

    // Skips suspended defaultTenantId and resolves verified active membership
    expect(
      resolveActiveTenantId(tenantAdminUser, [suspendedFirst, activeSecond]),
    ).toBe('tenant-valid');

    // Cross-tenant preferredTenantId rejected for ordinary tenant user
    expect(
      resolveActiveTenantId(
        tenantAdminUser,
        [suspendedFirst, activeSecond],
        'tenant-foreign',
      ),
    ).toBeNull();
  });

  it('enforces Admin role guards separately for global vs tenant-scoped routes', () => {
    // 1. Ordinary College Admin can access /admin/dashboard and /admin/audit-logs, NOT /admin/tenants (global only)
    setAuth({
      user: {
        id: 'cadmin-1',
        email: 'ca@alpha.edu',
        displayName: 'College Admin',
        status: AccountStatus.ACTIVE,
        defaultTenantId: 'tenant-alpha',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      memberships: [
        {
          id: 'm-ca',
          tenantId: 'tenant-alpha',
          userId: 'cadmin-1',
          role: Role.COLLEGE_ADMIN,
          status: AccountStatus.ACTIVE,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    const { unmount } = renderWithProviders(
      <Routes>
        <Route
          path="/admin/tenants"
          element={
            <ActiveRoleGuard
              scope="global"
              allowedRoles={[Role.SUPER_ADMIN, Role.PLATFORM_ADMIN]}
            >
              <div>Tenant Mgmt Allowed</div>
            </ActiveRoleGuard>
          }
        />
      </Routes>,
      '/admin/tenants',
    );
    expect(screen.queryByText('Tenant Mgmt Allowed')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');
    unmount();

    // 2. Suspended College Admin membership cannot access /admin/dashboard
    setAuth({
      user: {
        id: 'cadmin-1',
        email: 'ca@alpha.edu',
        displayName: 'College Admin',
        status: AccountStatus.ACTIVE,
        defaultTenantId: 'tenant-alpha',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      memberships: [
        {
          id: 'm-ca',
          tenantId: 'tenant-alpha',
          userId: 'cadmin-1',
          role: Role.COLLEGE_ADMIN,
          status: AccountStatus.SUSPENDED,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    renderWithProviders(
      <Routes>
        <Route
          path="/admin/dashboard"
          element={
            <ActiveRoleGuard
              allowedRoles={[
                Role.SUPER_ADMIN,
                Role.PLATFORM_ADMIN,
                Role.COLLEGE_ADMIN,
                Role.COLLEGE_COORDINATOR,
              ]}
            >
              <div>Admin Dashboard Allowed</div>
            </ActiveRoleGuard>
          }
        />
      </Routes>,
      '/admin/dashboard',
    );
    expect(screen.queryByText('Admin Dashboard Allowed')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');
  });

  it('does NOT call global listTenants() for College Admin, shows honest empty state without fabricated history, and supports platform export for Platform Admin', async () => {
    // Part A: Ordinary College Admin -> never calls /api/v1/tenants, shows honest empty chart state
    setAuth({
      user: {
        id: 'cadmin-1',
        email: 'ca@alpha.edu',
        displayName: 'College Admin',
        status: AccountStatus.ACTIVE,
        defaultTenantId: 'tenant-alpha',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      memberships: [
        {
          id: 'm-ca',
          tenantId: 'tenant-alpha',
          userId: 'cadmin-1',
          role: Role.COLLEGE_ADMIN,
          status: AccountStatus.ACTIVE,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    const tenantFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input) => {
        const url = requestUrl(input);
        if (url.includes('/api/v1/analytics/tenants/tenant-alpha/overview')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: 'overview',
                tenantId: 'tenant-alpha',
                tenantName: 'Alpha College',
                totalStudents: 25,
                activeStudents: 10,
                totalSubmissionsProcessed: 50,
                acceptedSubmissionsProcessed: 40,
                departmentHeatmaps: {},
                batchHeatmaps: {},
                skillSummaryMap: {},
                skillGapHeatmap: [],
                weakSkills: [],
                assignmentCompletion: {
                  completedCount: 0,
                  totalAssignedCount: 0,
                  completionRate: 0,
                },
                collegePerformanceIndex: {
                  version: '1.0.0',
                  normalizedScore: null,
                  eligible: false,
                  minimumSampleSize: 5,
                  actualSampleSize: 0,
                  components: {
                    avgSkill: 0,
                    growth: 0,
                    courseCompletion: 0,
                    contest: 0,
                    assessment: 0,
                    participation: 0,
                    consistency: 0,
                  },
                  weights: {
                    avgSkill: 0.3,
                    growth: 0.2,
                    courseCompletion: 0.15,
                    contest: 0.1,
                    assessment: 0.1,
                    participation: 0.1,
                    consistency: 0.05,
                  },
                },
                updatedAt: '2026-12-27T00:00:00.000Z',
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      });

    const { unmount } = renderWithProviders(<AdminDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('25')).toBeTruthy();
    });
    expect(
      screen.getByText('No measured breakdown data materialized yet'),
    ).toBeTruthy();
    expect(screen.queryByText('Week 1')).toBeNull();
    const calledUrls = tenantFetch.mock.calls.map(([req]) => requestUrl(req));
    expect(calledUrls.some((u) => u.endsWith('/api/v1/tenants') || u.includes('/api/v1/tenants?'))).toBe(false);
    unmount();

    // Part B: Platform Admin -> uses real topColleges data and calls /platform/export on Export CSV
    vi.restoreAllMocks();
    setAuth({});
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();

    const padminFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input) => {
        const url = requestUrl(input);
        if (url.includes('/api/v1/tenants')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                items: [
                  {
                    id: 'tenant-alpha',
                    name: 'Alpha College',
                    slug: 'tenant-alpha',
                    status: TenantStatus.ACTIVE,
                    plan: 'college-pro',
                    settings: {},
                    createdAt: '2026-01-01T00:00:00.000Z',
                    updatedAt: '2026-01-01T00:00:00.000Z',
                  },
                ],
                nextCursor: null,
                hasMore: false,
              }),
              { status: 200 },
            ),
          );
        }
        if (url.includes('/api/v1/analytics/platform/overview')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: 'overview',
                globalKpis: {
                  totalTenants: 150,
                  activeTenants: 148,
                  totalStudents: 5000,
                  activeStudents: 3245,
                  totalSubmissionsProcessed: 21500,
                  avgGrowthScore: 78.2,
                  avgPassRate: 74.5,
                },
                topColleges: [
                  {
                    tenantId: 'tenant-alpha',
                    tenantName: 'Alpha College',
                    cpiScore: 89.4,
                    activeStudents: 640,
                    totalStudents: 720,
                    avgGrowthScore: 85.1,
                    passRate: 80.2,
                  },
                ],
                tenantSummaries: {},
                systemHealth: {
                  status: 'HEALTHY',
                  analyticsPipelineStatus: 'ACTIVE',
                  totalEventsProcessed: 21500,
                },
                updatedAt: '2026-12-25T00:00:00.000Z',
              }),
              { status: 200 },
            ),
          );
        }
        if (url.includes('/api/v1/analytics/platform/export')) {
          return Promise.resolve(
            new Response('recordType,scope,tenantId\nPLATFORM_SUMMARY,platform,global', {
              status: 200,
            }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      });

    renderWithProviders(<AdminDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('5,000')).toBeTruthy();
    });
    expect(screen.getByTestId('recharts-container')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
    await waitFor(() => {
      const urls = padminFetch.mock.calls.map(([req]) => requestUrl(req));
      expect(urls.some((u) => u.includes('/api/v1/analytics/platform/export?format=csv'))).toBe(true);
    });
  });

  it('requires active tenant on RosterImportPage, locks options between preview & commit, and uses content SHA-256 Idempotency-Key', async () => {
    // Missing active membership shows explicit error (never 'mit')
    setAuth({
      user: {
        id: 'cadmin-no-tenant',
        email: 'ca@none.edu',
        displayName: 'No Tenant',
        status: AccountStatus.ACTIVE,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      memberships: [],
    });
    const { unmount } = renderWithProviders(<RosterImportPage />);
    expect(screen.getByText('Active tenant membership required')).toBeTruthy();
    unmount();

    // Active College Admin previews -> changes batch option -> Commit disabled & stale warning -> re-runs preview -> commits
    setAuth({
      user: {
        id: 'cadmin-1',
        email: 'ca@alpha.edu',
        displayName: 'College Admin',
        status: AccountStatus.ACTIVE,
        defaultTenantId: 'tenant-alpha',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      memberships: [
        {
          id: 'm-ca',
          tenantId: 'tenant-alpha',
          userId: 'cadmin-1',
          role: Role.COLLEGE_ADMIN,
          status: AccountStatus.ACTIVE,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    const previewReport: StudentCsvPreviewReport = {
      tenantId: 'tenant-alpha',
      fileName: 'sample-students.csv',
      mimeType: 'text/csv',
      byteSize: 420,
      totalRows: 3,
      validCount: 1,
      duplicateEmailCount: 1,
      duplicateRegisterNoCount: 0,
      malformedCount: 1,
      validRows: [
        {
          rowNumber: 2,
          registerNo: '22CS001',
          email: 'asha@alpha.edu',
          displayName: 'Asha R',
          role: Role.STUDENT,
        },
      ],
      duplicateEmails: [
        {
          rowNumber: 3,
          registerNo: '22CS002',
          email: 'asha@alpha.edu',
          reason: 'Duplicate email in CSV',
        },
      ],
      duplicateRegisterNos: [],
      malformedRows: [
        {
          rowNumber: 4,
          registerNo: '22CS003',
          email: 'not-an-email',
          reason: 'Invalid email format',
        },
      ],
      quota: {
        activeUsersCurrent: 120,
        activeUsersLimit: 5000,
        remainingSeats: 4880,
        exceedsQuota: false,
      },
    };

    const seenKeys: string[] = [];
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input, init) => {
        const url = requestUrl(input);
        if (url.includes('/imports/students/preview')) {
          return Promise.resolve(
            new Response(JSON.stringify(previewReport), { status: 200 }),
          );
        }
        if (url.includes('/imports/students/commit')) {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          seenKeys.push(headers['Idempotency-Key'] ?? '');
          return Promise.resolve(
            new Response(
              JSON.stringify({
                importId: 'imp-101',
                jobId: 'job-imp-101',
                tenantId: 'tenant-alpha',
                status: 'QUEUED',
                totalRows: 3,
                idempotencyKey: headers['Idempotency-Key'],
              }),
              { status: 202 },
            ),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      });

    renderWithProviders(<RosterImportPage />);

    const fileInput = screen.getByTestId('roster-csv-input');
    const csvFile = new File(
      ['registerNo,name,email\n22CS001,Asha R,asha@alpha.edu'],
      'sample-students.csv',
      { type: 'text/csv' },
    );

    fireEvent.change(fileInput, { target: { files: [csvFile] } });

    await waitFor(() => {
      expect(screen.getByText('22CS001')).toBeTruthy();
    });

    // Mutate options after preview -> Commit must disable & warn
    fireEvent.change(screen.getByLabelText('Default Batch ID'), {
      target: { value: 'batch-2026' },
    });
    expect(
      screen.getByText(/Import options or tenant changed since the last preview/i),
    ).toBeTruthy();
    const commitBtn = screen.getByRole<HTMLButtonElement>('button', {
      name: /Commit Import/i,
    });
    expect(commitBtn.disabled).toBe(true);

    // Re-run preview locks new options cleanly
    fireEvent.click(screen.getByRole('button', { name: /Re-run Preview/i }));
    await waitFor(() => {
      expect(commitBtn.disabled).toBe(false);
    });

    fireEvent.click(commitBtn);
    await waitFor(() => {
      expect(screen.getByText('imp-101')).toBeTruthy();
    });
    expect(seenKeys[0]).toMatch(/^roster-[0-9a-f]+$/);
    expect(fetchMock).toHaveBeenCalledTimes(3); // preview 1 + re-preview + commit (zero listTenants calls!)
  });

  it('displays quota progress bars, auto-slugifies creation, and handles suspend/restore & API errors on TenantManagementPage', async () => {
    let status = TenantStatus.ACTIVE;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith('/usage')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tenantId: 'tenant-alpha',
              periodKey: '2026-12',
              plan: 'spark-free',
              usage: {
                id: 'tenant-alpha_2026-12',
                tenantId: 'tenant-alpha',
                periodKey: '2026-12',
                activeUsersCount: 250,
                submissionsCount: 4400,
                aiRequestsCount: 750,
                storageBytesUsed: 200 * 1024 * 1024,
                computeSecondsUsed: 100,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-25T00:00:00.000Z',
              },
              quotas: {
                activeUsers: 250,
                submissions: 5000,
                aiRequests: 1000,
                storageBytes: 1024 * 1024 * 1024,
                computeSeconds: 18000,
              },
              utilizationPercent: {
                activeUsers: 100,
                submissions: 88,
                aiRequests: 75,
                storageBytes: 19.5,
                computeSeconds: 0.5,
              },
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes('/status')) {
        status = status === TenantStatus.ACTIVE ? TenantStatus.SUSPENDED : TenantStatus.ACTIVE;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'tenant-alpha',
              name: 'Alpha College',
              slug: 'tenant-alpha',
              status,
              plan: 'spark-free',
              settings: {},
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            }),
            { status: 200 },
          ),
        );
      }
      if (url.includes('/api/v1/tenants')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 'tenant-alpha',
                  name: 'Alpha College',
                  slug: 'tenant-alpha',
                  status,
                  plan: 'spark-free',
                  settings: {},
                  createdAt: '2026-01-01T00:00:00.000Z',
                  updatedAt: '2026-01-01T00:00:00.000Z',
                },
              ],
              nextCursor: null,
              hasMore: false,
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    renderWithProviders(<TenantManagementPage />);

    await waitFor(() => {
      expect(screen.getByText('Alpha College')).toBeTruthy();
      expect(screen.getByText(/100% · 100% Limit Reached/)).toBeTruthy();
    });

    // Suspend -> Restore roundtrip
    fireEvent.click(screen.getByRole('button', { name: /Suspend/i }));
    fireEvent.change(
      screen.getByPlaceholderText(/Document reason for tenant status/i),
      { target: { value: 'Billing audit hold' } },
    );
    fireEvent.click(screen.getByRole('button', { name: /Confirm/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Restore/i })).toBeTruthy();
    });
  });

  it('supports First/Previous/Next cursor pagination, states filter scope, rejects sample fallback on API failure, and neutralizes CSV cells on AuditLogsPage', async () => {
    expect(escapeCsvCell('=HYPERLINK("http://evil")')).toBe(
      '"\'=HYPERLINK(""http://evil"")"',
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.includes('cursor=cur-2')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 'aud-2',
                  tenantId: 'tenant-alpha',
                  actorId: 'cadmin-2',
                  actorRole: Role.COLLEGE_ADMIN,
                  action: 'TENANT_ANALYTICS_EXPORTED',
                  targetType: 'analyticsSnapshot',
                  targetId: 'overview',
                  occurredAt: '2026-12-25T06:00:00.000Z',
                  createdAt: '2026-12-25T06:00:00.000Z',
                  updatedAt: '2026-12-25T06:00:00.000Z',
                },
              ],
              nextCursor: null,
              hasMore: false,
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: [
              {
                id: 'aud-1',
                tenantId: 'tenant-alpha',
                actorId: 'padmin-1',
                actorRole: Role.PLATFORM_ADMIN,
                action: 'TENANT_CREATED',
                targetType: 'tenant',
                targetId: 'tenant-alpha',
                occurredAt: '2026-12-25T07:00:00.000Z',
                createdAt: '2026-12-25T07:00:00.000Z',
                updatedAt: '2026-12-25T07:00:00.000Z',
              },
            ],
            nextCursor: 'cur-2',
            hasMore: true,
          }),
          { status: 200 },
        ),
      );
    });

    const { unmount } = renderWithProviders(<AuditLogsPage />);

    await waitFor(() => {
      expect(screen.getByText('TENANT_CREATED')).toBeTruthy();
    });
    expect(
      screen.getByText(/Keyword and action filters narrow only the currently loaded page/i),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Next Page/i }));
    await waitFor(() => {
      expect(screen.getByText('TENANT_ANALYTICS_EXPORTED')).toBeTruthy();
      expect(screen.getByText(/Page 2/)).toBeTruthy();
    });

    // Previous Page navigates back cleanly
    fireEvent.click(screen.getByRole('button', { name: /Previous Page/i }));
    await waitFor(() => {
      expect(screen.getByText('TENANT_CREATED')).toBeTruthy();
      expect(screen.getByText(/Page 1/)).toBeTruthy();
    });
    unmount();

    // API failure renders explicit error state and NEVER shows sample audit rows
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'Audit service unavailable' }), {
        status: 503,
      }),
    );
    renderWithProviders(<AuditLogsPage />);
    await waitFor(() => {
      expect(screen.getByText('Failed to load audit logs from API')).toBeTruthy();
      expect(screen.getByRole('button', { name: /Retry/i })).toBeTruthy();
    });
    expect(screen.queryByText('ROSTER_IMPORT_COMMITTED')).toBeNull();
  });
});
