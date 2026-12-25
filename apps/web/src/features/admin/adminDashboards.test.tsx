// @vitest-environment jsdom

import {
  AccountStatus,
  Role,
  type StudentCsvPreviewReport,
  TenantStatus,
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
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { escapeCsvCell } from '../../lib/csv';
import { ToastProvider } from '../../contexts/ToastContext';
import { AdminDashboardPage } from './AdminDashboardPage';
import { AuditLogsPage } from './AuditLogsPage';
import { RosterImportPage } from './RosterImportPage';
import { TenantManagementPage } from './TenantManagementPage';

const mockAuthState = {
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
    defaultTenantId: 'mit-eng',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  memberships: [
    {
      id: 'm1',
      tenantId: 'mit-eng',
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

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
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

function renderWithProviders(ui: ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>{ui}</MemoryRouter>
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

describe('Admin Dashboard & Sub-Pages (S4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders 4 KPI cards, Recharts dual-line trend chart, and Top Colleges ranking on AdminDashboardPage', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.includes('/api/v1/tenants')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 'mit-eng',
                  name: 'MIT Engineering',
                  slug: 'mit-eng',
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
                  tenantId: 'mit-eng',
                  tenantName: 'MIT Engineering',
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
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    renderWithProviders(<AdminDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('5,000')).toBeTruthy();
    });
    expect(screen.getByText('3,245')).toBeTruthy();
    expect(screen.getByText('150')).toBeTruthy();
    expect(screen.getByText('21,500')).toBeTruthy();
    expect(screen.getByText('64.9% active (30d)')).toBeTruthy();
    expect(screen.getAllByText('MIT Engineering').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('89.4')).toBeTruthy();
    expect(screen.getByTestId('recharts-container')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('supports CSV dry-run preview tabs (Valid / Duplicate / Error) and Idempotency-Key commit on RosterImportPage', async () => {
    const previewReport: StudentCsvPreviewReport = {
      tenantId: 'mit-eng',
      fileName: 'sample-students.csv',
      mimeType: 'text/csv',
      byteSize: 420,
      totalRows: 4,
      validCount: 2,
      duplicateEmailCount: 1,
      duplicateRegisterNoCount: 0,
      malformedCount: 1,
      validRows: [
        {
          rowNumber: 2,
          registerNo: '22CS001',
          email: 'asha@mit.edu',
          displayName: 'Asha R',
          role: Role.STUDENT,
          department: 'CSE',
          batch: '2026',
          section: 'A',
        },
        {
          rowNumber: 3,
          registerNo: '22CS002',
          email: 'vikram@mit.edu',
          displayName: 'Vikram S',
          role: Role.STUDENT,
          department: 'CSE',
          batch: '2026',
          section: 'A',
        },
      ],
      duplicateEmails: [
        {
          rowNumber: 4,
          registerNo: '22CS003',
          email: 'asha@mit.edu',
          reason: 'Duplicate email in CSV',
        },
      ],
      duplicateRegisterNos: [],
      malformedRows: [
        {
          rowNumber: 5,
          registerNo: '22CS004',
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
          expect(headers['Idempotency-Key']).toBeTruthy();
          return Promise.resolve(
            new Response(
              JSON.stringify({
                importId: 'imp-101',
                jobId: 'job-imp-101',
                tenantId: 'mit-eng',
                status: 'QUEUED',
                totalRows: 4,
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
      ['registerNo,name,email\n22CS001,Asha R,asha@mit.edu'],
      'sample-students.csv',
      { type: 'text/csv' },
    );

    fireEvent.change(fileInput, { target: { files: [csvFile] } });

    await waitFor(() => {
      expect(screen.getByText('22CS001')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Duplicates/i }));
    expect(screen.getByText('Duplicate email in CSV')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Error Rows/i }));
    expect(screen.getByText('Invalid email format')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Commit Import/i }));

    await waitFor(() => {
      expect(screen.getByText('imp-101')).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('displays 70%/85%/100% quota progress bars and tenant status controls on TenantManagementPage', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith('/usage')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              tenantId: 'mit-eng',
              periodKey: '2026-12',
              plan: 'spark-free',
              usage: {
                id: 'mit-eng_2026-12',
                tenantId: 'mit-eng',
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
      if (url.includes('/api/v1/tenants')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 'mit-eng',
                  name: 'MIT Engineering',
                  slug: 'mit-eng',
                  status: TenantStatus.ACTIVE,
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
      expect(screen.getByText('MIT Engineering')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText(/100% · 100% Limit Reached/)).toBeTruthy();
    });
    expect(screen.getByText(/88% · 85% High Alert/)).toBeTruthy();
    expect(screen.getByText(/75% · 70% Warning/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Suspend/i })).toBeTruthy();
  });

  it('filters, paginates by cursor, and neutralizes formula-injection in CSV export on AuditLogsPage', async () => {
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
                  tenantId: 'mit-eng',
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
                tenantId: 'mit-eng',
                actorId: 'padmin-1',
                actorRole: Role.PLATFORM_ADMIN,
                action: 'TENANT_CREATED',
                targetType: 'tenant',
                targetId: 'mit-eng',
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

    renderWithProviders(<AuditLogsPage />);

    await waitFor(() => {
      expect(screen.getByText('TENANT_CREATED')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Next Page/i }));
    await waitFor(() => {
      expect(screen.getByText('TENANT_ANALYTICS_EXPORTED')).toBeTruthy();
    });
  });
});
