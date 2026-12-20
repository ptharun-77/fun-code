// @vitest-environment jsdom

import {
  AccountStatus,
  CheckerType,
  DifficultyLevel,
  ProblemStatus,
  ProblemVisibility,
  Role,
} from '@fun-code/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import { ToastProvider } from '../../contexts/ToastContext';
import { ProblemsCmsPage } from './ProblemsCmsPage';

const mockUseAuth = vi.fn<() => AuthContextValue>();

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

const MOCK_PROBLEMS = [
  {
    id: 'prob-two-sum',
    problemNumber: 1,
    slug: 'two-sum',
    title: 'Two Sum',
    difficulty: DifficultyLevel.EASY,
    visibility: ProblemVisibility.PUBLIC,
    status: ProblemStatus.PUBLISHED,
    tags: ['Arrays', 'Hash Table'],
    skills: ['Hashing'],
    supportedLanguages: ['python-3.12', 'cpp-17', 'java-21', 'node-22'],
    submissionsCount: 1842,
    currentVersionId: 'v1',
    isPublic: true,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  },
  {
    id: 'prob-median',
    problemNumber: 4,
    slug: 'median-of-two-sorted-arrays',
    title: 'Median of Two Sorted Arrays',
    difficulty: DifficultyLevel.HARD,
    visibility: ProblemVisibility.PUBLIC,
    status: ProblemStatus.ARCHIVED,
    tags: ['Binary Search'],
    skills: ['Partitioning'],
    supportedLanguages: ['python-3.12'],
    submissionsCount: 642,
    currentVersionId: 'v1',
    isPublic: true,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  },
];

describe('ProblemsCmsPage', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({
      firebaseUser: {
        uid: 'admin-1',
        getIdToken: vi.fn().mockResolvedValue('mock-jwt-token'),
      } as unknown as FirebaseUser,
      user: {
        id: 'admin-1',
        email: 'admin@funcode.dev',
        displayName: 'Platform Admin',
        status: AccountStatus.ACTIVE,
        globalRole: Role.PLATFORM_ADMIN,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
      memberships: [],
      loading: false,
      error: null,
      refreshProfile: vi.fn().mockResolvedValue(undefined),
      signOut: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders header, filter bar, data table, and toggles problem status Published <-> Disabled', async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url.includes('/api/v1/problems/cms') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: MOCK_PROBLEMS,
              nextCursor: null,
              hasMore: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/api/v1/problems/prob-two-sum') && method === 'PATCH') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              problem: { ...MOCK_PROBLEMS[0], status: ProblemStatus.ARCHIVED },
              versions: [],
              activeVersion: null,
              draftVersion: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <ToastProvider>
        <ProblemsCmsPage />
      </ToastProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Problems' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Add Problem/i })).toBeTruthy();
    expect(screen.getByLabelText('Filter by difficulty')).toBeTruthy();
    expect(screen.getByLabelText('Filter by topic')).toBeTruthy();
    expect(screen.getByLabelText('Filter by status')).toBeTruthy();
    expect(screen.getByLabelText('Search problems')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText('Two Sum')).toBeTruthy();
      expect(screen.getByText('Median of Two Sorted Arrays')).toBeTruthy();
    });

    expect(screen.getByText('1,842')).toBeTruthy();
    expect(screen.getAllByText('Published').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Disabled').length).toBeGreaterThanOrEqual(2);

    const toggle = screen.getByRole('switch', {
      name: 'Toggle status for Two Sum',
    });
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false');
    });

    const patchCall = fetchMock.mock.calls.find(
      ([u, opts]) =>
        u.includes('/api/v1/problems/prob-two-sum') &&
        opts?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    const rawBody = patchCall?.[1]?.body;
    expect(typeof rawBody === 'string' ? JSON.parse(rawBody) : null).toEqual({
      status: ProblemStatus.ARCHIVED,
    });
  });

  it('opens the 5-tab editor when editing a problem and loads hidden test vault', async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url.includes('/api/v1/problems/cms') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [MOCK_PROBLEMS[0]],
              nextCursor: null,
              hasMore: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/api/v1/problems/prob-two-sum/cms') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              problem: MOCK_PROBLEMS[0],
              versions: [
                {
                  id: 'v1',
                  tenantId: 'platform',
                  problemId: 'prob-two-sum',
                  versionNumber: 1,
                  status: ProblemStatus.PUBLISHED,
                  statementMarkdown: 'Find two indices that add up to target.',
                  inputFormat: 'n target, then array',
                  outputFormat: 'i j',
                  constraintsMarkdown: '2 <= n <= 10^5',
                  sampleTestCases: [{ input: '4 9\n2 7 11 15', expectedOutput: '0 1' }],
                  supportedLanguages: ['python-3.12', 'cpp-17'],
                  starterCodeByLanguage: {
                    'python-3.12': 'def two_sum(): pass',
                    'cpp-17': 'int main() {}',
                  },
                  timeLimitMs: 2000,
                  memoryLimitMb: 256,
                  checkerConfig: { type: CheckerType.WHITESPACE },
                  createdBy: 'admin-1',
                  createdAt: '2026-12-20T00:00:00.000Z',
                  updatedAt: '2026-12-20T00:00:00.000Z',
                },
              ],
              activeVersion: {
                id: 'v1',
                tenantId: 'platform',
                problemId: 'prob-two-sum',
                versionNumber: 1,
                status: ProblemStatus.PUBLISHED,
                statementMarkdown: 'Find two indices that add up to target.',
                inputFormat: 'n target, then array',
                outputFormat: 'i j',
                constraintsMarkdown: '2 <= n <= 10^5',
                sampleTestCases: [{ input: '4 9\n2 7 11 15', expectedOutput: '0 1' }],
                supportedLanguages: ['python-3.12', 'cpp-17'],
                starterCodeByLanguage: {
                  'python-3.12': 'def two_sum(): pass',
                  'cpp-17': 'int main() {}',
                },
                timeLimitMs: 2000,
                memoryLimitMb: 256,
                checkerConfig: { type: CheckerType.WHITESPACE },
                createdBy: 'admin-1',
                createdAt: '2026-12-20T00:00:00.000Z',
                updatedAt: '2026-12-20T00:00:00.000Z',
              },
              draftVersion: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      if (url.includes('/api/v1/problems/prob-two-sum/test-suites')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'v1',
              serverOnly: true,
              tenantId: 'platform',
              problemId: 'prob-two-sum',
              problemVersionId: 'v1',
              testCases: [
                {
                  id: 'tc-hidden-1',
                  input: '2 6\n3 3',
                  expectedOutput: '0 1',
                  isHidden: true,
                  weight: 100,
                  category: 'boundary',
                },
              ],
              privateEditorialMarkdown: 'Use a hash map.',
              totalWeight: 100,
              createdBy: 'admin-1',
              createdAt: '2026-12-20T00:00:00.000Z',
              updatedAt: '2026-12-20T00:00:00.000Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <ToastProvider>
        <ProblemsCmsPage />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Two Sum')).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText('Edit Two Sum'));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy();
    });

    expect(screen.getByRole('tab', { name: /Statement & Examples/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Starter Code/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Public vs Hidden Tests/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Checker Mode/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Reviewer Approval/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Public vs Hidden Tests/i }));
    expect(screen.getByText('tc-hidden-1')).toBeTruthy();
    expect(screen.getByDisplayValue('Use a hash map.')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Checker Mode/i }));
    expect(screen.getByText('Exact Match')).toBeTruthy();
    expect(screen.getByText('SQL Read-Only')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Reviewer Approval/i }));
    expect(screen.getByText(/Live Published/i)).toBeTruthy();
  });
});
