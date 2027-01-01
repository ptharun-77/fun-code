// @vitest-environment jsdom

import {
  AccountStatus,
  AssignmentStatus,
  ContestStatus,
  type Membership,
  ProblemVisibility,
  Role,
  SubmissionStatus,
  type User,
  Verdict,
} from '@fun-code/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import type { RealtimeContextValue } from '../../contexts/RealtimeContext';
import type { ToastContextValue } from '../../contexts/ToastContext';
import { StudentDashboardPage } from './StudentDashboardPage';

const mockUseAuth = vi.fn<() => AuthContextValue>();
const mockUseRealtime = vi.fn<() => RealtimeContextValue>();
const mockUseToast = vi.fn<() => ToastContextValue>();

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../contexts/RealtimeContext', () => ({
  useRealtime: () => mockUseRealtime(),
}));

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => mockUseToast(),
}));

function makeUser(): User {
  return {
    id: 'uid-1',
    email: 'vandana@funcode.edu',
    displayName: 'Vandana Sharma',
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeMembership(): Membership {
  return {
    id: 'mem-1',
    tenantId: 'nit-campus',
    userId: 'uid-1',
    role: Role.STUDENT,
    status: AccountStatus.ACTIVE,
    department: 'Computer Science',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeAuthState(
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  return {
    firebaseUser: { uid: 'uid-1' } as unknown as FirebaseUser,
    user: makeUser(),
    memberships: [makeMembership()],
    loading: false,
    error: null,
    refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeRealtimeState(
  overrides: Partial<RealtimeContextValue> = {},
): RealtimeContextValue {
  return {
    status: 'connected',
    isReady: true,
    lastError: null,
    readyPayload: null,
    subscribeToSubmission: vi.fn().mockResolvedValue({ ok: true }),
    unsubscribeFromSubmission: vi.fn().mockResolvedValue({ ok: true }),
    onSubmissionStatus: vi.fn(() => vi.fn()),
    onSubmissionResult: vi.fn(() => vi.fn()),
    ...overrides,
  };
}

function makeToastState(): ToastContextValue {
  return {
    toasts: [],
    toast: vi.fn(() => 'toast-1'),
    success: vi.fn(() => 'toast-1'),
    error: vi.fn(() => 'toast-1'),
    warning: vi.fn(() => 'toast-1'),
    info: vi.fn(() => 'toast-1'),
    dismiss: vi.fn(),
    clearAll: vi.fn(),
  };
}

describe('StudentDashboardPage', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue(makeAuthState());
    mockUseRealtime.mockReturnValue(makeRealtimeState());
    mockUseToast.mockReturnValue(makeToastState());
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders authenticated student welcome, real membership metadata, Byte companion, and honest empty states', () => {
    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: 'Welcome back, Vandana' }),
    ).toBeTruthy();
    expect(screen.getByText('nit-campus')).toBeTruthy();
    expect(screen.getByText('Live Judge Connected')).toBeTruthy();
    expect(
      screen.getByRole('img', {
        name: 'Zazu standing beside your workspace summary',
      }),
    ).toBeTruthy();

    expect(screen.getByText('No active assignments yet')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('tab', { name: 'Recent Submissions (0)' }),
    );
    expect(screen.getByText('No submissions recorded yet')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('tab', { name: 'Upcoming Contests (0)' }),
    );
    expect(screen.getByText('No upcoming contests scheduled')).toBeTruthy();
  });

  it('renders provided assignments, submissions, contests, skills, and certificates without fabricating metrics', () => {
    render(
      <MemoryRouter>
        <StudentDashboardPage
          data={{
            assignments: [
              {
                id: 'asg-1',
                tenantId: 'nit-campus',
                title: 'Graphs & Shortest Paths Lab',
                description: 'Implement Dijkstra and BFS shortest paths.',
                problemIds: ['prob-1', 'prob-2'],
                status: AssignmentStatus.PUBLISHED,
                dueAt: '2026-12-30T18:00:00.000Z',
                createdBy: 'mentor-1',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
            submissions: [
              {
                id: 'sub-1',
                tenantId: 'nit-campus',
                userId: 'uid-1',
                problemId: 'two-sum',
                problemVersionId: 'ver-1',
                languageId: 'python3',
                sourceCode: 'print(1)',
                status: SubmissionStatus.COMPLETED,
                verdict: Verdict.ACCEPTED,
                score: 100,
                passedTestCount: 10,
                totalTestCount: 10,
                executionTimeMs: 18,
                queuedAt: '2026-01-01T00:00:00.000Z',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
            contests: [
              {
                id: 'con-1',
                tenantId: 'nit-campus',
                title: 'Winter Algorithm Cup',
                slug: 'winter-algorithm-cup',
                description: 'Rated campus algorithmic contest.',
                problemIds: ['prob-1'],
                startsAt: '2026-12-28T10:00:00.000Z',
                endsAt: '2026-12-28T12:00:00.000Z',
                status: ContestStatus.UPCOMING,
                isRated: true,
                visibility: ProblemVisibility.TENANT,
                createdBy: 'mentor-1',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
            skills: ['Python', 'Dynamic Programming'],
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Graphs & Shortest Paths Lab')).toBeTruthy();
    expect(screen.getByText('Python')).toBeTruthy();
    expect(screen.getByText('Dynamic Programming')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('tab', { name: 'Recent Submissions (1)' }),
    );
    expect(screen.getByText('Problem #two-sum')).toBeTruthy();
    expect(screen.getByText('ACCEPTED')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('tab', { name: 'Upcoming Contests (1)' }),
    );
    expect(screen.getByText('Winter Algorithm Cup')).toBeTruthy();
  });

  it('renders loading skeletons and auth error recovery state', () => {
    const refreshProfile = vi
      .fn<() => Promise<void>>()
      .mockResolvedValue(undefined);
    mockUseAuth.mockReturnValue(
      makeAuthState({
        loading: true,
        user: null,
        refreshProfile,
      }),
    );

    const { rerender } = render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText('Loading student dashboard')).toBeTruthy();

    mockUseAuth.mockReturnValue(
      makeAuthState({
        loading: false,
        user: null,
        error: { code: 'NETWORK_ERROR', message: 'Profile service unreachable' },
        refreshProfile,
      }),
    );

    rerender(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('alert').textContent).toContain(
      'Unable to load your student profile',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refreshProfile).toHaveBeenCalledTimes(1);
  });

  it('normalizes wrapped { items: [...] } API payloads without crashing dashboard sections', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes('/api/v1/students/')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              skills: [{ skillId: 'sk-1', skillName: 'Graphs' }],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ items: [] }),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: {
          uid: 'uid-1',
          getIdToken: vi.fn().mockResolvedValue('mock-jwt-token'),
        } as unknown as FirebaseUser,
      }),
    );

    render(
      <MemoryRouter>
        <StudentDashboardPage />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText('No active assignments yet'),
    ).toBeTruthy();
    expect(screen.getByText('Graphs')).toBeTruthy();

    vi.unstubAllGlobals();
  });
});
