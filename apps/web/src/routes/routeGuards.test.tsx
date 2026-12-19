// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  AccountStatus,
  Role,
  type Membership,
  type User,
} from '@fun-code/contracts';
import type { User as FirebaseUser } from 'firebase/auth';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { AuthContextValue } from '../contexts/AuthContext';

const mockUseAuth = vi.fn<() => AuthContextValue>();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

import { AuthenticatedRoute, PublicRoute, RoleRoute } from './index';

function makeFirebaseUser(uid = 'uid-1'): FirebaseUser {
  return { uid, email: 'user@example.edu' } as unknown as FirebaseUser;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'uid-1',
    email: 'user@example.edu',
    displayName: 'Test User',
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeMembership(overrides: Partial<Membership> = {}): Membership {
  return {
    id: 'tenant-1_uid-1',
    tenantId: 'tenant-1',
    userId: 'uid-1',
    role: Role.STUDENT,
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeAuthState(
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  return {
    firebaseUser: null,
    user: null,
    memberships: [],
    loading: false,
    error: null,
    refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...overrides,
  };
}

function LoginProbe() {
  const location = useLocation();
  const state = location.state as { from?: { pathname?: string; search?: string } } | null;
  return (
    <div>
      <div data-testid="login-page">Login Page</div>
      <div data-testid="from-path">
        {state?.from ? `${state.from.pathname ?? ''}${state.from.search ?? ''}` : 'none'}
      </div>
    </div>
  );
}

describe('Frontend Route Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows loading state while auth/profile initialization is pending', () => {
    mockUseAuth.mockReturnValue(makeAuthState({ loading: true }));

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route
            path="/dashboard"
            element={
              <AuthenticatedRoute>
                <div>Protected Content</div>
              </AuthenticatedRoute>
            }
          />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('status').textContent).toContain('Verifying session...');
    expect(screen.queryByText('Protected Content')).toBeNull();
    expect(screen.queryByTestId('login-page')).toBeNull();
  });

  it('redirects unauthenticated users to /login and preserves attempted destination', () => {
    mockUseAuth.mockReturnValue(makeAuthState({ loading: false, firebaseUser: null, user: null }));

    render(
      <MemoryRouter initialEntries={['/problems/two-sum?tab=editorial']}>
        <Routes>
          <Route
            path="/problems/:slug"
            element={
              <AuthenticatedRoute>
                <div>Protected Problem</div>
              </AuthenticatedRoute>
            }
          />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('login-page')).toBeTruthy();
    expect(screen.getByTestId('from-path').textContent).toBe('/problems/two-sum?tab=editorial');
    expect(screen.queryByText('Protected Problem')).toBeNull();
  });

  it('does not treat a Firebase user without a valid ACTIVE backend profile as authorized', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        loading: false,
        firebaseUser: makeFirebaseUser(),
        user: null,
      }),
    );

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route
            path="/dashboard"
            element={
              <AuthenticatedRoute>
                <div>Protected Dashboard</div>
              </AuthenticatedRoute>
            }
          />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('login-page')).toBeTruthy();
    expect(screen.queryByText('Protected Dashboard')).toBeNull();
  });

  it('allows authenticated users with an ACTIVE backend profile into AuthenticatedRoute', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        loading: false,
        firebaseUser: makeFirebaseUser(),
        user: makeUser(),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route element={<AuthenticatedRoute />}>
            <Route path="/dashboard" element={<div>Protected Dashboard</div>} />
          </Route>
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Protected Dashboard')).toBeTruthy();
  });

  it('redirects authenticated users away from guest-only PublicRoute and avoids infinite redirect loops', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        loading: false,
        firebaseUser: makeFirebaseUser(),
        user: makeUser(),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route
            path="/login"
            element={
              <PublicRoute guestOnly redirectTo="/dashboard">
                <div>Guest Login Form</div>
              </PublicRoute>
            }
          />
          <Route path="/dashboard" element={<div>Authenticated Home</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Authenticated Home')).toBeTruthy();
    expect(screen.queryByText('Guest Login Form')).toBeNull();

    cleanup();

    // If redirectTo matches current pathname, render children without looping
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route
            path="/dashboard"
            element={
              <PublicRoute guestOnly redirectTo="/dashboard">
                <div>Loop Safe Content</div>
              </PublicRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Loop Safe Content')).toBeTruthy();
  });

  it('enforces allowed and denied global roles', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser(),
        user: makeUser({ globalRole: Role.PLATFORM_ADMIN }),
      }),
    );

    const { rerender } = render(
      <MemoryRouter initialEntries={['/platform']}>
        <Routes>
          <Route
            path="/platform"
            element={
              <RoleRoute
                scope="global"
                allowedRoles={[Role.SUPER_ADMIN, Role.PLATFORM_ADMIN]}
              >
                <div>Platform Console</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Platform Console')).toBeTruthy();

    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser(),
        user: makeUser({ globalRole: Role.STUDENT }),
      }),
    );

    rerender(
      <MemoryRouter initialEntries={['/platform']}>
        <Routes>
          <Route
            path="/platform"
            element={
              <RoleRoute
                scope="global"
                allowedRoles={[Role.SUPER_ADMIN, Role.PLATFORM_ADMIN]}
              >
                <div>Platform Console</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Platform Console')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');
  });

  it('enforces allowed and denied tenant roles and never grants Super Admin emergency tenant access', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser(),
        user: makeUser({ globalRole: Role.SUPER_ADMIN }),
        memberships: [makeMembership({ tenantId: 'tenant-1', role: Role.COLLEGE_ADMIN })],
      }),
    );

    const { rerender } = render(
      <MemoryRouter initialEntries={['/t/tenant-1/admin']}>
        <Routes>
          <Route
            path="/t/:tenantId/admin"
            element={
              <RoleRoute scope="tenant" allowedRoles={[Role.COLLEGE_ADMIN]}>
                <div>Tenant Admin Panel</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Tenant Admin Panel')).toBeTruthy();

    // Super Admin without membership in tenant-2 must still be denied in frontend
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser(),
        user: makeUser({ globalRole: Role.SUPER_ADMIN }),
        memberships: [makeMembership({ tenantId: 'tenant-1', role: Role.COLLEGE_ADMIN })],
      }),
    );

    rerender(
      <MemoryRouter initialEntries={['/t/tenant-2/admin']}>
        <Routes>
          <Route
            path="/t/:tenantId/admin"
            element={
              <RoleRoute
                scope="tenant"
                tenantId="tenant-2"
                allowedRoles={[Role.SUPER_ADMIN, Role.COLLEGE_ADMIN]}
              >
                <div>Tenant 2 Admin Panel</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Tenant 2 Admin Panel')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');
  });

  it('denies tenant access when tenant ID is missing, membership is inactive, or membership is missing', () => {
    // 1. Missing tenant ID
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser(),
        user: makeUser({ defaultTenantId: 'tenant-1' }),
        memberships: [makeMembership({ tenantId: 'tenant-1', role: Role.COLLEGE_ADMIN })],
      }),
    );

    const { rerender } = render(
      <MemoryRouter initialEntries={['/tenant-admin']}>
        <Routes>
          <Route
            path="/tenant-admin"
            element={
              <RoleRoute scope="tenant" allowedRoles={[Role.COLLEGE_ADMIN]}>
                <div>Tenant Admin</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Tenant Admin')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');

    // 2. Inactive membership (SUSPENDED)
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser(),
        user: makeUser(),
        memberships: [
          makeMembership({
            tenantId: 'tenant-1',
            role: Role.COLLEGE_ADMIN,
            status: AccountStatus.SUSPENDED,
          }),
        ],
      }),
    );

    rerender(
      <MemoryRouter initialEntries={['/tenant-admin']}>
        <Routes>
          <Route
            path="/tenant-admin"
            element={
              <RoleRoute
                scope="tenant"
                tenantId="tenant-1"
                allowedRoles={[Role.COLLEGE_ADMIN]}
              >
                <div>Tenant Admin</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Tenant Admin')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');

    // 3. Missing membership
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser(),
        user: makeUser(),
        memberships: [],
      }),
    );

    rerender(
      <MemoryRouter initialEntries={['/tenant-admin']}>
        <Routes>
          <Route
            path="/tenant-admin"
            element={
              <RoleRoute
                scope="tenant"
                tenantId="tenant-1"
                allowedRoles={[Role.COLLEGE_ADMIN]}
              >
                <div>Tenant Admin</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Tenant Admin')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');
  });

  it('revokes access immediately when user/account changes (no stale access)', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-a'),
        user: makeUser({ id: 'uid-a', globalRole: Role.PLATFORM_ADMIN }),
        memberships: [
          makeMembership({
            userId: 'uid-a',
            tenantId: 'tenant-1',
            role: Role.COLLEGE_ADMIN,
          }),
        ],
      }),
    );

    const { rerender } = render(
      <MemoryRouter initialEntries={['/t/tenant-1/manage']}>
        <Routes>
          <Route
            path="/t/:tenantId/manage"
            element={
              <RoleRoute scope="tenant" allowedRoles={[Role.COLLEGE_ADMIN]}>
                <div>Manage College</div>
              </RoleRoute>
            }
          />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Manage College')).toBeTruthy();

    // Switch to User B who only has STUDENT role in tenant-1
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-b'),
        user: makeUser({ id: 'uid-b', email: 'b@example.edu' }),
        memberships: [
          makeMembership({
            id: 'tenant-1_uid-b',
            userId: 'uid-b',
            tenantId: 'tenant-1',
            role: Role.STUDENT,
          }),
        ],
      }),
    );

    rerender(
      <MemoryRouter initialEntries={['/t/tenant-1/manage']}>
        <Routes>
          <Route
            path="/t/:tenantId/manage"
            element={
              <RoleRoute scope="tenant" allowedRoles={[Role.COLLEGE_ADMIN]}>
                <div>Manage College</div>
              </RoleRoute>
            }
          />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Manage College')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Access Denied');
  });
});
