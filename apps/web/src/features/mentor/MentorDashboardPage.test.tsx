// @vitest-environment jsdom

import {
  AccountStatus,
  DifficultyLevel,
  Role,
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
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../contexts/ToastContext';
import { MentorDashboardPage } from './MentorDashboardPage';

const mockMentorAuth = {
  firebaseUser: {
    uid: 'mentor-1',
    getIdToken: vi.fn().mockResolvedValue('jwt-mentor'),
  } as unknown as FirebaseUser,
  user: {
    id: 'mentor-1',
    email: 'mentor@mit.edu',
    displayName: 'Prof. Iyer',
    status: AccountStatus.ACTIVE,
    defaultTenantId: 'mit-eng',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  memberships: [
    {
      id: 'mem-m1',
      tenantId: 'mit-eng',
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

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockMentorAuth,
}));

function renderMentor(ui: ReactNode) {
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

describe('MentorDashboardPage (S4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders assigned students table, weak-topic heatmap, Student 360 slide-over, and Create Intervention workflow', async () => {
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
                tenantId: 'mit-eng',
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
                tenantId: 'mit-eng',
                studentId: 'stu-arjun',
                materialized: true,
                snapshot: {
                  id: 'stu-arjun',
                  tenantId: 'mit-eng',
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
                    tenantId: 'mit-eng',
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
          url.includes('/api/v1/intelligence/students/stu-arjun/recommendations/') &&
          init?.method === 'POST'
        ) {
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

    // Click student row to open Student 360 slide-over
    const studentCell = screen.getAllByText('Arjun Menon')[0];
    if (!studentCell) {
      throw new Error('Expected Arjun Menon row to be rendered');
    }
    fireEvent.click(studentCell);

    await waitFor(() => {
      expect(screen.getByText('Scoped Student 360')).toBeTruthy();
      expect(screen.getByText('Reinforce 1D DP State Transitions')).toBeTruthy();
    });

    // Open Create Intervention modal & submit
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
