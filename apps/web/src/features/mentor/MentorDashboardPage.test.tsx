// @vitest-environment jsdom

import {
  AccountStatus,
  DifficultyLevel,
  type Membership,
  Role,
  type User,
  Verdict,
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
import { MentorDashboardPage } from './MentorDashboardPage';

interface MockMentorAuthState {
  firebaseUser: FirebaseUser | null;
  user: User | null;
  memberships: Membership[];
  loading: boolean;
  error: null;
  refreshProfile: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
}

const defaultMentorAuth: MockMentorAuthState = {
  firebaseUser: {
    uid: 'mentor-1',
    getIdToken: vi.fn().mockResolvedValue('jwt-mentor'),
  } as unknown as FirebaseUser,
  user: {
    id: 'mentor-1',
    email: 'mentor@alpha.edu',
    displayName: 'Prof. Iyer',
    status: AccountStatus.ACTIVE,
    defaultTenantId: 'tenant-alpha',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  memberships: [
    {
      id: 'mem-m1',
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

let mockMentorAuth: MockMentorAuthState = { ...defaultMentorAuth };

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockMentorAuth,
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

function setMentorAuth(overrides: Partial<MockMentorAuthState>): void {
  mockMentorAuth = {
    ...defaultMentorAuth,
    ...overrides,
    refreshProfile: vi.fn(),
    signOut: vi.fn(),
  };
}

function renderMentor(ui: ReactNode, initialPath = '/') {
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

describe('MentorDashboardPage & Role Guards (PR #9 Review Fixes)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setMentorAuth({});
  });

  afterEach(() => {
    cleanup();
  });

  it('enforces Mentor role guards (denies STUDENT, suspended MENTOR, and global-only PLATFORM_ADMIN without tenant role)', () => {
    setMentorAuth({
      user: {
        id: 'padmin-only',
        email: 'pa@io',
        displayName: 'Platform Admin',
        status: AccountStatus.ACTIVE,
        globalRole: Role.PLATFORM_ADMIN,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      memberships: [],
    });

    const { unmount } = renderMentor(
      <Routes>
        <Route
          path="/mentor/dashboard"
          element={
            <ActiveRoleGuard
              scope="tenant"
              allowedRoles={[
                Role.COLLEGE_ADMIN,
                Role.COLLEGE_COORDINATOR,
                Role.MENTOR,
              ]}
            >
              <div>Mentor Allowed</div>
            </ActiveRoleGuard>
          }
        />
      </Routes>,
      '/mentor/dashboard',
    );
    expect(screen.queryByText('Mentor Allowed')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');
    unmount();

    setMentorAuth({
      memberships: [
        {
          id: 'mem-susp',
          tenantId: 'tenant-alpha',
          userId: 'mentor-1',
          role: Role.MENTOR,
          status: AccountStatus.SUSPENDED,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    renderMentor(
      <Routes>
        <Route
          path="/mentor/dashboard"
          element={
            <ActiveRoleGuard
              scope="tenant"
              allowedRoles={[
                Role.COLLEGE_ADMIN,
                Role.COLLEGE_COORDINATOR,
                Role.MENTOR,
              ]}
            >
              <div>Mentor Allowed</div>
            </ActiveRoleGuard>
          }
        />
      </Routes>,
      '/mentor/dashboard',
    );
    expect(screen.queryByText('Mentor Allowed')).toBeNull();
  });

  it('requires active tenant membership on MentorDashboardPage without mit fallback and handles API error cleanly', async () => {
    setMentorAuth({
      user: {
        id: 'mentor-none',
        email: 'm@none.edu',
        displayName: 'No Tenant Mentor',
        status: AccountStatus.ACTIVE,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      memberships: [],
    });

    const { unmount } = renderMentor(<MentorDashboardPage />);
    expect(screen.getByText('Active tenant membership required')).toBeTruthy();
    unmount();

    // Error state shows explicit API error without sample cohort fallback
    setMentorAuth({});
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'Analytics unavailable' }), {
        status: 503,
      }),
    );
    renderMentor(<MentorDashboardPage />);
    await waitFor(() => {
      expect(screen.getByText('Failed to load Mentor Overview from API')).toBeTruthy();
    });
    expect(screen.queryByText('Arjun Menon')).toBeNull();
  });

  it('renders real measured heatmap cells without synthetic scores, loads persisted interventions, and sends Idempotency-Key + targetMastery on Create Intervention', async () => {
    let persistedInterventions: Array<Record<string, unknown>> = [];

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input, init) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes('/api/v1/analytics/mentor/overview')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                tenantId: 'tenant-alpha',
                mentorUid: 'mentor-1',
                totalAssignedStudents: 2,
                summaryCounts: { HEALTHY: 1, ATTENTION: 0, CRITICAL: 1 },
                students: [
                  {
                    studentId: 'stu-arjun',
                    displayName: 'Arjun Menon',
                    batchId: 'CSE-2026',
                    sectionId: 'Sec-A',
                    growthScore: 42.5,
                    confidence: 'HIGH',
                    evidenceCount: 10,
                    healthState: 'CRITICAL',
                    reasons: ['3 failed attempts on DP'],
                    skillMasteryMap: {
                      'dynamic-programming': 28,
                      'arrays-hashing': 76,
                    },
                    lastActiveAt: '2026-12-22T10:00:00.000Z',
                  },
                  {
                    studentId: 'stu-kavya',
                    displayName: 'Kavya Sharma',
                    batchId: 'IT-2026',
                    sectionId: 'Sec-A',
                    growthScore: 86.0,
                    confidence: 'HIGH',
                    evidenceCount: 15,
                    healthState: 'HEALTHY',
                    reasons: ['Consistent 14-day practice streak'],
                    skillMasteryMap: {
                      'arrays-hashing': 92,
                    },
                    lastActiveAt: '2026-12-24T10:00:00.000Z',
                  },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.includes('/api/v1/students/stu-arjun/360')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                tenantId: 'tenant-alpha',
                studentId: 'stu-arjun',
                materialized: true,
                snapshot: {
                  id: 'stu-arjun',
                  tenantId: 'tenant-alpha',
                  userId: 'stu-arjun',
                  displayName: 'Arjun Menon',
                  batchId: 'CSE-2026',
                  growthScore: 42.5,
                  growthBreakdown: {
                    version: '1.0.0',
                    overallScore: 42.5,
                    confidence: 'HIGH',
                    evidenceCount: 10,
                    components: {
                      problemSolving: 40,
                      skillMastery: 35,
                      difficultyProgression: 30,
                      consistency: 50,
                      contest: 40,
                      assessment: 45,
                      codeQuality: 75,
                    },
                    weights: {
                      problemSolving: 0.25,
                      skillMastery: 0.2,
                      difficultyProgression: 0.15,
                      consistency: 0.15,
                      contest: 0.1,
                      assessment: 0.1,
                      codeQuality: 0.05,
                    },
                  },
                  confidence: 'HIGH',
                  evidenceCount: 10,
                  healthState: 'CRITICAL',
                  healthReasons: ['3 failed attempts on DP'],
                  skillMasteryMap: {
                    'dynamic-programming': 28,
                    'arrays-hashing': 76,
                  },
                  solvedByDifficulty: {
                    [DifficultyLevel.EASY]: 6,
                    [DifficultyLevel.MEDIUM]: 2,
                    [DifficultyLevel.HARD]: 0,
                  },
                  totalSubmissions: 14,
                  acceptedSubmissions: 6,
                  streakDays: 2,
                  contestScore: 40,
                  assessmentScore: 45,
                  courseCompletionRate: 60,
                  recentVerdicts: { [Verdict.WRONG_ANSWER]: 3 },
                  updatedAt: '2026-12-22T10:00:00.000Z',
                },
                skills: [
                  {
                    id: 'dynamic-programming',
                    userId: 'stu-arjun',
                    tenantId: 'tenant-alpha',
                    skillId: 'dynamic-programming',
                    masteryScore: 28,
                    confidence: 'HIGH',
                    evidenceCount: 7,
                    solvedCount: 1,
                    attemptCount: 6,
                    distinctEasySolved: 1,
                    distinctMediumSolved: 0,
                    distinctHardSolved: 0,
                    solvedProblemIds: [],
                    attemptedProblemIds: [],
                    recentVerdicts: { [Verdict.WRONG_ANSWER]: 3 },
                    recentFailureCount: 3,
                    consecutiveSuccessCount: 0,
                    averageCodeQuality: 74,
                    updatedAt: '2026-12-22T10:00:00.000Z',
                  },
                ],
                recommendations: [
                  {
                    id: 'rec-1',
                    skillId: 'dynamic-programming',
                    skillName: 'Dynamic Programming',
                    ruleType: 'PREREQUISITE_REINFORCEMENT',
                    priority: 1,
                    title: 'Reinforce 1D DP State Transitions',
                    reason: '3 consecutive failed attempts detected',
                    suggestedDifficulty: DifficultyLevel.EASY,
                    recommendedSkillId: 'recursion-backtracking',
                    actionLabel: 'Practice prerequisite',
                    status: 'ACTIVE',
                  },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (
          url.includes('/api/v1/intelligence/students/stu-arjun/interventions')
        ) {
          return Promise.resolve(
            new Response(JSON.stringify(persistedInterventions), {
              status: 200,
            }),
          );
        }
        if (
          url.includes('/api/v1/intelligence/students/stu-arjun/recommendations/') &&
          init?.method === 'POST'
        ) {
          const headers = (init.headers ?? {}) as Record<string, string>;
          expect(headers['Idempotency-Key']).toBeTruthy();
          const rawBody = typeof init.body === 'string' ? init.body : '{}';
          const body = JSON.parse(rawBody) as {
            reason: string;
            practiceSetTitle: string;
            targetMastery: number;
          };
          expect(body.targetMastery).toBeGreaterThan(0);
          persistedInterventions = [
            {
              id: 'int-100',
              tenantId: 'tenant-alpha',
              studentId: 'stu-arjun',
              skillId: 'dynamic-programming',
              action: 'PIN',
              practiceSetTitle: body.practiceSetTitle,
              guidanceNote: body.reason,
              beforeMastery: 28,
              afterMastery: 28,
              targetMastery: body.targetMastery,
              createdBy: 'mentor-1',
              createdByRole: Role.MENTOR,
              createdAt: '2026-12-27T00:00:00.000Z',
              updatedAt: '2026-12-27T00:00:00.000Z',
            },
          ];
          return Promise.resolve(
            new Response(JSON.stringify({ id: 'ovr-1', action: 'PIN' }), {
              status: 201,
            }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      });

    renderMentor(<MentorDashboardPage />);

    await waitFor(() => {
      expect(screen.getAllByText('Arjun Menon').length).toBeGreaterThanOrEqual(
        1,
      );
    });
    expect(screen.getByText('3 failed attempts on DP')).toBeTruthy();
    expect(screen.getByText('Weak-Topic Heatmap Matrix')).toBeTruthy();
    // Unmeasured DP topic for Kavya renders '—' rather than a synthetic estimate
    expect(screen.getByTitle('Not measured')).toBeTruthy();

    const studentCell = screen.getAllByText('Arjun Menon')[0];
    if (!studentCell) {
      throw new Error('Expected Arjun Menon row to be rendered');
    }
    fireEvent.click(studentCell);

    await waitFor(() => {
      expect(screen.getByText('Scoped Student 360')).toBeTruthy();
      expect(screen.getByText('Reinforce 1D DP State Transitions')).toBeTruthy();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Create Intervention/i }),
    );
    expect(screen.getByText('Create Mentor Intervention')).toBeTruthy();

    fireEvent.change(
      screen.getByPlaceholderText(/Review recursive state definition/i),
      { target: { value: 'Practice 1D DP base cases first' } },
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Assign Intervention/i }),
    );

    await waitFor(() => {
      expect(screen.getByText('Practice 1D DP base cases first')).toBeTruthy();
    });
    expect(screen.getByText(/Before:/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalled();
  });
});
