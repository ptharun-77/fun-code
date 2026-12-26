// @vitest-environment jsdom

import {
  AccountStatus,
  DifficultyLevel,
  type Membership,
  ProgrammingLanguage,
  Role,
  SubmissionStatus,
  type User,
  Verdict,
} from '@fun-code/contracts';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import type { RealtimeContextValue } from '../../contexts/RealtimeContext';
import type { ToastContextValue } from '../../contexts/ToastContext';
import { ProfilePage } from './ProfilePage';
import { SettingsPage } from './SettingsPage';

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
    lastLoginAt: '2026-12-20T10:00:00.000Z',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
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
    joinedAt: '2026-09-02T00:00:00.000Z',
    createdAt: '2026-09-02T00:00:00.000Z',
    updatedAt: '2026-09-02T00:00:00.000Z',
  };
}

function makeAuthState(
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  return {
    firebaseUser: {
      uid: 'uid-1',
      getIdToken: vi.fn<() => Promise<string>>().mockResolvedValue('mock-token'),
    } as unknown as FirebaseUser,
    user: makeUser(),
    memberships: [makeMembership()],
    loading: false,
    error: null,
    refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeRealtimeState(): RealtimeContextValue {
  return {
    status: 'connected',
    isReady: true,
    lastError: null,
    readyPayload: null,
    subscribeToSubmission: vi.fn().mockResolvedValue({ ok: true }),
    unsubscribeFromSubmission: vi.fn().mockResolvedValue({ ok: true }),
    onSubmissionStatus: vi.fn(() => () => undefined),
    onSubmissionResult: vi.fn(() => () => undefined),
  };
}

function makeToastState(): ToastContextValue {
  return {
    toasts: [],
    toast: vi.fn(() => '1'),
    success: vi.fn(() => '1'),
    error: vi.fn(() => '1'),
    warning: vi.fn(() => '1'),
    info: vi.fn(() => '1'),
    dismiss: vi.fn(),
    clearAll: vi.fn(),
  };
}

describe('Phase 6 — Student 360 Profile & Settings', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue(makeAuthState());
    mockUseRealtime.mockReturnValue(makeRealtimeState());
    mockUseToast.mockReturnValue(makeToastState());

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;

        if (url.includes('/api/v1/submissions')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: { items: [], nextCursor: null, hasMore: false },
              }),
              { status: 200 },
            ),
          );
        }

        if (url.endsWith('/api/v1/auth/revoke-sessions') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(JSON.stringify({ data: { revoked: true } }), {
              status: 200,
            }),
          );
        }

        return Promise.resolve(
          new Response(JSON.stringify({ message: 'Not found' }), { status: 404 }),
        );
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders real AuthContext identity, Byte mascot encouragement, placement disclaimer, and honest empty states', () => {
    render(
      <MemoryRouter>
        <ProfilePage data={{ submissions: [] }} />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: 'Vandana Sharma' }),
    ).toBeTruthy();
    expect(screen.getByText('nit-campus')).toBeTruthy();
    expect(screen.getByText(/Computer Science/)).toBeTruthy();
    expect(
      screen.getByRole('img', {
        name: 'Zazu standing on a platform and cheering you on',
      }),
    ).toBeTruthy();
    expect(
      screen.getByText('Small steps today, big achievements tomorrow!'),
    ).toBeTruthy();
    expect(
      screen.getByText('Evidence summary — not a placement guarantee.'),
    ).toBeTruthy();
    expect(screen.getByText('DSA coverage')).toBeTruthy();
    expect(screen.getByText('Communication')).toBeTruthy();
    expect(
      screen.getByText('No recorded activity in the last 12 months'),
    ).toBeTruthy();
    expect(screen.getByText('No certificates issued yet')).toBeTruthy();
  });

  it('renders 12-month ActivityHeatmap, real studentProfile XP/streak, skills, and certificate verification links', () => {
    const todayIso = new Date().toISOString();
    render(
      <MemoryRouter>
        <ProfilePage
          data={{
            studentProfile: {
              id: 'sp-1',
              tenantId: 'nit-campus',
              userId: 'uid-1',
              rollNumber: '23CS1042',
              batch: '2026-A',
              graduationYear: 2027,
              department: 'Computer Science',
              bio: 'Focused on graph algorithms and systems.',
              preferredLanguage: ProgrammingLanguage.PYTHON,
              skills: ['Graphs', 'Dynamic Programming'],
              xpTotal: 420,
              streakDays: 6,
              createdAt: '2026-09-01T00:00:00.000Z',
              updatedAt: todayIso,
            },
            submissions: [
              {
                id: 'sub-1',
                tenantId: 'nit-campus',
                userId: 'uid-1',
                problemId: 'two-sum',
                problemVersionId: 'ver-1',
                languageId: 'python-3.12',
                sourceCode: 'print(1)',
                status: SubmissionStatus.COMPLETED,
                verdict: Verdict.ACCEPTED,
                score: 100,
                passedTestCount: 5,
                totalTestCount: 5,
                queuedAt: todayIso,
                createdAt: todayIso,
                updatedAt: todayIso,
              },
            ],
            skillSnapshot: {
              id: 'ss-1',
              tenantId: 'nit-campus',
              userId: 'uid-1',
              capturedAt: todayIso,
              overallScore: 78,
              topicScores: { Graphs: 85 },
              solvedByDifficulty: {
                [DifficultyLevel.EASY]: 10,
                [DifficultyLevel.MEDIUM]: 4,
                [DifficultyLevel.HARD]: 1,
              },
              recentVerdicts: { [Verdict.ACCEPTED]: 15 },
              createdAt: todayIso,
              updatedAt: todayIso,
            },
            certificates: [
              {
                id: 'cert-1',
                tenantId: 'nit-campus',
                userId: 'uid-1',
                recipientName: 'Vandana Sharma',
                title: 'DSA Foundations',
                verificationCode: 'FC-2026-XYZ',
                isPublic: true,
                issuedAt: todayIso,
                createdAt: todayIso,
                updatedAt: todayIso,
              },
            ],
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getAllByText('420 XP').length).toBeGreaterThan(0);
    expect(screen.getByText('6d')).toBeTruthy();
    expect(
      screen.getByText("Look how far you've come. Keep shining!"),
    ).toBeTruthy();
    expect(screen.getByText('Graphs · 85%')).toBeTruthy();
    expect(screen.getByText('100% Acceptance (1/1)')).toBeTruthy();
    expect(
      screen.getByRole('img', {
        name: /12-month activity heatmap showing 1 activity across 1 active day/i,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Verify DSA Foundations' }).getAttribute('href'),
    ).toBe('/certificates/verify/FC-2026-XYZ');
  });

  it('renders loading skeletons and error retry state on ProfilePage', () => {
    const onRetry = vi.fn();
    mockUseAuth.mockReturnValue(makeAuthState({ loading: true, user: null }));

    const { rerender } = render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Loading student profile')).toBeTruthy();

    mockUseAuth.mockReturnValue(makeAuthState({ loading: false }));
    rerender(
      <MemoryRouter>
        <ProfilePage data={{ error: 'Profile service offline', onRetry }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert').textContent).toContain(
      'Profile service offline',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('validates SettingsPage profile fields, toggles privacy/notifications honestly, and revokes sessions', async () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    );

    // Validation check
    fireEvent.change(screen.getByLabelText('Full name'), {
      target: { value: 'A' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Profile Changes' }),
    );
    expect(
      await screen.findByText('Full name must be at least 2 characters.'),
    ).toBeTruthy();

    // Valid name without backend callback shows honest notice
    fireEvent.change(screen.getByLabelText('Full name'), {
      target: { value: 'Vandana Sharma' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Profile Changes' }),
    );
    expect(
      await screen.findByText(/Profile persistence endpoint is not yet connected/i),
    ).toBeTruthy();

    // Switch toggles & honest save notice
    const publicSwitch = screen.getByRole('switch', {
      name: 'Public profile visibility',
    });
    expect(publicSwitch.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(publicSwitch);
    expect(publicSwitch.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(
      screen.getByRole('button', { name: 'Save Privacy Settings' }),
    );
    expect(
      await screen.findByText(/Privacy visibility endpoint is not yet connected/i),
    ).toBeTruthy();

    // Real POST /api/v1/auth/revoke-sessions call
    fireEvent.click(
      screen.getByRole('button', { name: 'Revoke All Active Sessions' }),
    );
    await waitFor(() => {
      expect(
        screen.getByText(/All refresh tokens have been revoked/i),
      ).toBeTruthy();
    });
  });
});
