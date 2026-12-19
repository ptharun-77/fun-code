// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import {
  AccountStatus,
  Role,
  type Membership,
  type User,
} from '@fun-code/contracts';
import type { User as FirebaseUser } from 'firebase/auth';
import type { ComponentType } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from '../components/ErrorBoundary';
import type { AuthContextValue } from '../contexts/AuthContext';

const mockUseAuth = vi.fn<() => AuthContextValue>();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

import { AuthenticatedRoute, lazyRoute, RoleRoute } from './index';

function makeAuthState(
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  const user: User = {
    id: 'uid-1',
    email: 'user@example.edu',
    displayName: 'Ada Lovelace',
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const membership: Membership = {
    id: 'tenant-1_uid-1',
    tenantId: 'tenant-1',
    userId: 'uid-1',
    role: Role.STUDENT,
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  return {
    firebaseUser: { uid: 'uid-1' } as unknown as FirebaseUser,
    user,
    memberships: [membership],
    loading: false,
    error: null,
    refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('Lazy Loading Infrastructure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue(makeAuthState());
  });

  afterEach(() => {
    cleanup();
  });

  it('shows Suspense fallback with RouteLoading while module resolves and renders resolved component with props', async () => {
    interface FeatureProps {
      heading: string;
    }

    let resolveModule!: (mod: { default: ComponentType<FeatureProps> }) => void;
    const modulePromise = new Promise<{ default: ComponentType<FeatureProps> }>(
      (resolve) => {
        resolveModule = resolve;
      },
    );

    const LazyFeature = lazyRoute<FeatureProps>(() => modulePromise, {
      loadingLabel: 'Loading feature module...',
    });

    render(<LazyFeature heading="Algorithm Practice" />);

    expect(screen.getByRole('status').textContent).toBe(
      'Loading feature module...',
    );

    resolveModule({
      default: ({ heading }: FeatureProps) => <h1>{heading}</h1>,
    });

    await waitFor(() => {
      expect(screen.getByText('Algorithm Practice')).toBeTruthy();
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('composes cleanly inside AuthenticatedRoute and RoleRoute and keeps auth loading separate from route loading', async () => {
    let resolvePage!: (mod: { default: ComponentType }) => void;
    const pagePromise = new Promise<{ default: ComponentType }>((resolve) => {
      resolvePage = resolve;
    });

    const LazyStudentPage = lazyRoute(() => pagePromise);

    // Phase 1: Auth is loading -> shows auth verification label, not route loading
    mockUseAuth.mockReturnValue(
      makeAuthState({ loading: true, firebaseUser: null, user: null }),
    );

    const { rerender } = render(
      <MemoryRouter initialEntries={['/t/tenant-1/practice']}>
        <Routes>
          <Route element={<AuthenticatedRoute />}>
            <Route
              path="/t/:tenantId/practice"
              element={
                <RoleRoute scope="tenant" allowedRoles={[Role.STUDENT]}>
                  <LazyStudentPage />
                </RoleRoute>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('status').textContent).toBe('Verifying session...');

    // Phase 2: Auth resolves -> RoleRoute renders LazyStudentPage -> Suspense shows route loading
    mockUseAuth.mockReturnValue(makeAuthState({ loading: false }));

    rerender(
      <MemoryRouter initialEntries={['/t/tenant-1/practice']}>
        <Routes>
          <Route element={<AuthenticatedRoute />}>
            <Route
              path="/t/:tenantId/practice"
              element={
                <RoleRoute scope="tenant" allowedRoles={[Role.STUDENT]}>
                  <LazyStudentPage />
                </RoleRoute>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('status').textContent).toBe('Loading page...');

    // Phase 3: Lazy chunk resolves -> renders protected feature content
    resolvePage({
      default: () => <div>Student Practice Workspace</div>,
    });

    await waitFor(() => {
      expect(screen.getByText('Student Practice Workspace')).toBeTruthy();
    });
  });

  it('propagates lazy module load failures to ErrorBoundary', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {
        // suppress expected React error boundary console output
      });

    const FailingLazyRoute = lazyRoute(() =>
      Promise.reject<{ default: ComponentType }>(
        new Error('ChunkLoadError: failed to fetch module'),
      ),
    );

    render(
      <ErrorBoundary>
        <FailingLazyRoute />
      </ErrorBoundary>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        'Something went wrong',
      );
    });

    consoleErrorSpy.mockRestore();
  });
});
