// @vitest-environment jsdom

import {
  AccountStatus,
  type Membership,
  Role,
  type User,
} from '@fun-code/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  render,
  screen,
} from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { ToastProvider } from '../contexts/ToastContext';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

interface MockAuthState {
  firebaseUser: FirebaseUser | null;
  user: User | null;
  memberships: Membership[];
  loading: boolean;
  error: null;
  refreshProfile: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
}

let mockAuthState: MockAuthState;

function makeStudentAuth(): MockAuthState {
  return {
    firebaseUser: {
      uid: 'student-1',
      email: 'student@mit.edu',
      getIdToken: vi.fn().mockResolvedValue('jwt-student'),
    } as unknown as FirebaseUser,
    user: {
      id: 'student-1',
      email: 'student@mit.edu',
      displayName: 'Riya Patel',
      status: AccountStatus.ACTIVE,
      defaultTenantId: 'tenant-alpha',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    memberships: [
      {
        id: 'm-stu',
        tenantId: 'tenant-alpha',
        userId: 'student-1',
        role: Role.STUDENT,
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
}

function makeCollegeAdminAuth(): MockAuthState {
  return {
    firebaseUser: {
      uid: 'cadmin-1',
      email: 'admin@mit.edu',
      getIdToken: vi.fn().mockResolvedValue('jwt-cadmin'),
    } as unknown as FirebaseUser,
    user: {
      id: 'cadmin-1',
      email: 'admin@mit.edu',
      displayName: 'Dean Rao',
      status: AccountStatus.ACTIVE,
      defaultTenantId: 'tenant-alpha',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    memberships: [
      {
        id: 'm-cadmin',
        tenantId: 'tenant-alpha',
        userId: 'cadmin-1',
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
}

function makeMentorAuth(): MockAuthState {
  return {
    firebaseUser: {
      uid: 'mentor-1',
      email: 'mentor@mit.edu',
      getIdToken: vi.fn().mockResolvedValue('jwt-mentor'),
    } as unknown as FirebaseUser,
    user: {
      id: 'mentor-1',
      email: 'mentor@mit.edu',
      displayName: 'Prof. Iyer',
      status: AccountStatus.ACTIVE,
      defaultTenantId: 'tenant-alpha',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    memberships: [
      {
        id: 'm-mentor',
        tenantId: 'tenant-alpha',
        userId: 'mentor-1',
        role: Role.MENTOR,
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
}

function makePlatformAdminAuth(): MockAuthState {
  return {
    firebaseUser: {
      uid: 'padmin-1',
      email: 'platform@funcode.dev',
      getIdToken: vi.fn().mockResolvedValue('jwt-padmin'),
    } as unknown as FirebaseUser,
    user: {
      id: 'padmin-1',
      email: 'platform@funcode.dev',
      displayName: 'Platform Ops',
      status: AccountStatus.ACTIVE,
      globalRole: Role.PLATFORM_ADMIN,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    memberships: [],
    loading: false,
    error: null,
    refreshProfile: vi.fn(),
    signOut: vi.fn(),
  };
}

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../contexts/RealtimeContext', () => ({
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
      <div style={{ width: 600, height: 260 }}>{children}</div>
    ),
  };
});

function renderAppAt(path: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('AppRoutes integration', () => {
  beforeEach(() => {
    mockAuthState = makeStudentAuth();
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.includes('/api/v1/contests')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve([
                {
                  id: 'c-live-1',
                  title: 'Campus Coding Cup',
                  scope: 'COLLEGE',
                  durationMinutes: 90,
                  status: 'LIVE',
                  startsAt: '2026-12-29T12:00:00.000Z',
                },
              ]),
          });
        }
        if (url.includes('/api/v1/certificates/verify/cert-active-1')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                certificateId: 'cert-active-1',
                studentName: 'Riya Patel',
                collegeName: 'MIT Engineering',
                courseName: 'Algorithms Mastery',
                issuedAt: '2026-12-01T00:00:00.000Z',
                status: 'ACTIVE',
                downloadUrl: '/api/v1/certificates/verify/cert-active-1/pdf',
              }),
          });
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [] }),
        });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('preserves public V1-V5 routes (/invite/:token and /certificates/verify/:certificateId)', async () => {
    mockAuthState = {
      ...makeStudentAuth(),
      firebaseUser: null,
      user: null,
      memberships: [],
    };

    renderAppAt('/invite/sample-invite-token');
    expect(
      await screen.findByRole(
        'heading',
        { name: 'Accept workspace invitation' },
        { timeout: 5000 },
      ),
    ).toBeTruthy();

    cleanup();

    renderAppAt('/certificates/verify/cert-active-1');
    expect(
      await screen.findByText('Certificate Verified', {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByText('Riya Patel')).toBeTruthy();
  });

  it('keeps authenticated student feature routes available without falling through to /', async () => {
    renderAppAt('/ai-mentor');
    expect(
      await screen.findByRole(
        'heading',
        { name: /AI Coach/i },
        { timeout: 10_000 },
      ),
    ).toBeTruthy();

    cleanup();
    renderAppAt('/assignments');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Courses & Learning Paths/i },
        { timeout: 10_000 },
      ),
    ).toBeTruthy();

    cleanup();
    renderAppAt('/contests');
    expect(
      await screen.findByText('Campus Coding Cup', {}, { timeout: 10_000 }),
    ).toBeTruthy();

    cleanup();
    renderAppAt('/leaderboard');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Leaderboard/i },
        { timeout: 10_000 },
      ),
    ).toBeTruthy();

    cleanup();
    renderAppAt('/certificates');
    expect(
      await screen.findByText('No certificates issued yet', {}, { timeout: 10_000 }),
    ).toBeTruthy();

    cleanup();
    renderAppAt('/certificates/builder');
    expect(
      await screen.findByText('Access Denied', {}, { timeout: 5000 }),
    ).toBeTruthy();

    cleanup();
    mockAuthState = makeCollegeAdminAuth();
    renderAppAt('/certificates/builder');
    expect(
      await screen.findByText('Certificate Template Builder', {}, { timeout: 10_000 }),
    ).toBeTruthy();
  }, 25_000);

  it('resolves /admin/analytics, /admin/users, Admin, and Mentor routes through the shared AppShell and enforces role guards', async () => {
    // Student is blocked from /admin/analytics, /admin/users, and /mentor/dashboard
    renderAppAt('/admin/users');
    expect(await screen.findByText('Access Denied', {}, { timeout: 5000 })).toBeTruthy();

    cleanup();
    renderAppAt('/admin/analytics');
    expect(await screen.findByText('Access Denied', {}, { timeout: 5000 })).toBeTruthy();

    cleanup();
    renderAppAt('/mentor/dashboard');
    expect(await screen.findByText('Access Denied', {}, { timeout: 5000 })).toBeTruthy();

    // College Admin renders /admin/analytics via shared AppShell (with Primary nav landmark)
    cleanup();
    mockAuthState = makeCollegeAdminAuth();
    renderAppAt('/admin/analytics');
    expect(
      await screen.findByText('College Analytics Dashboard', {}, { timeout: 25_000 }),
    ).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Analytics' }).getAttribute('aria-current'),
    ).toBe('page');

    // College Admin on /admin/users renders Roster Import via shared AppShell
    cleanup();
    renderAppAt('/admin/users');
    expect(
      await screen.findByText('Bulk Student Roster Import', {}, { timeout: 25_000 }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Cohort & Users' })
        .getAttribute('aria-current'),
    ).toBe('page');

    // Mentor on /admin/users sees Mentor Intervention Dashboard cleanly
    cleanup();
    mockAuthState = makeMentorAuth();
    renderAppAt('/admin/users');
    expect(
      await screen.findByText('Mentor Intervention Dashboard', {}, { timeout: 25_000 }),
    ).toBeTruthy();

    // College Admin is denied on global-only /admin/tenants, while Platform Admin succeeds
    cleanup();
    mockAuthState = makeCollegeAdminAuth();
    renderAppAt('/admin/tenants');
    expect(await screen.findByText('Access Denied', {}, { timeout: 25_000 })).toBeTruthy();

    cleanup();
    mockAuthState = makePlatformAdminAuth();
    renderAppAt('/admin/tenants');
    expect(
      await screen.findByText('Tenant & Quota Management', {}, { timeout: 25_000 }),
    ).toBeTruthy();

    // Admin Audit Logs route renders via shared AppShell
    cleanup();
    renderAppAt('/admin/audit-logs');
    expect(
      await screen.findByText('Security Audit Logs', {}, { timeout: 25_000 }),
    ).toBeTruthy();
  }, 60_000);
});
