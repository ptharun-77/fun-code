// @vitest-environment jsdom

import { AccountStatus, type User } from '@fun-code/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FirebaseError } from 'firebase/app';
import type { Auth, User as FirebaseUser, UserCredential } from 'firebase/auth';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import type { ToastContextValue } from '../../contexts/ToastContext';

const firebaseMocks = vi.hoisted(() => ({
  mockAuth: { name: 'mock-auth' } as unknown as Auth,
  signInWithEmailAndPassword: vi.fn<
    (auth: Auth, email: string, password: string) => Promise<UserCredential>
  >(),
  sendPasswordResetEmail: vi.fn<
    (auth: Auth, email: string) => Promise<void>
  >(),
  createUserWithEmailAndPassword: vi.fn<
    (auth: Auth, email: string, password: string) => Promise<UserCredential>
  >(),
  updateProfile: vi.fn<
    (user: FirebaseUser, profile: { displayName?: string | null }) => Promise<void>
  >(),
}));

const mockUseAuth = vi.fn<() => AuthContextValue>();
const mockUseToast = vi.fn<() => ToastContextValue>();

vi.mock('firebase/auth', () => ({
  signInWithEmailAndPassword: firebaseMocks.signInWithEmailAndPassword,
  sendPasswordResetEmail: firebaseMocks.sendPasswordResetEmail,
  createUserWithEmailAndPassword: firebaseMocks.createUserWithEmailAndPassword,
  updateProfile: firebaseMocks.updateProfile,
}));

vi.mock('../../lib/firebase', () => ({
  getFirebaseAuth: () => firebaseMocks.mockAuth,
}));

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => mockUseToast(),
}));

import { LoginPage } from './LoginPage';
import { SignupPage } from './SignupPage';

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

function makeActiveUser(): User {
  return {
    id: 'uid-1',
    email: 'vandana@funcode.edu',
    displayName: 'Vandana Sharma',
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Auth Pages (LoginPage & SignupPage)', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue(makeAuthState());
    mockUseToast.mockReturnValue(makeToastState());
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('validates login form inputs and shows accessible error messages', async () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'not-an-email' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'short' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByText('Enter a valid email address'),
    ).toBeTruthy();
    expect(
      await screen.findByText('Password must be at least 8 characters'),
    ).toBeTruthy();
    expect(firebaseMocks.signInWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it('submits valid login credentials to Firebase Auth and maps Firebase errors cleanly', async () => {
    firebaseMocks.signInWithEmailAndPassword.mockRejectedValueOnce(
      new FirebaseError('auth/invalid-credential', 'Invalid credential'),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'student@funcode.edu' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(firebaseMocks.signInWithEmailAndPassword).toHaveBeenCalledWith(
        firebaseMocks.mockAuth,
        'student@funcode.edu',
        'password123',
      );
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Invalid email or password.');
  });

  it('redirects from LoginPage to /dashboard only when Firebase + ACTIVE backend user are verified', async () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: { uid: 'uid-1' } as unknown as FirebaseUser,
        user: makeActiveUser(),
      }),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard" element={<div>Dashboard Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Dashboard Route')).toBeTruthy();
  });

  it('validates signup password confirmation and calls Firebase createUserWithEmailAndPassword + updateProfile', async () => {
    const createdFbUser = {
      uid: 'new-uid',
      email: 'new@funcode.edu',
    } as unknown as FirebaseUser;

    firebaseMocks.createUserWithEmailAndPassword.mockResolvedValueOnce({
      user: createdFbUser,
    } as unknown as UserCredential);
    firebaseMocks.updateProfile.mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={['/signup']}>
        <SignupPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Full name'), {
      target: { value: 'Vandana Sharma' },
    });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'new@funcode.edu' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'StrongPass123' },
    });
    fireEvent.change(screen.getByLabelText('Confirm password'), {
      target: { value: 'MismatchPass' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Passwords do not match')).toBeTruthy();
    expect(firebaseMocks.createUserWithEmailAndPassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Confirm password'), {
      target: { value: 'StrongPass123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => {
      expect(firebaseMocks.createUserWithEmailAndPassword).toHaveBeenCalledWith(
        firebaseMocks.mockAuth,
        'new@funcode.edu',
        'StrongPass123',
      );
      expect(firebaseMocks.updateProfile).toHaveBeenCalledWith(createdFbUser, {
        displayName: 'Vandana Sharma',
      });
    });
  });

  it('does not redirect from SignupPage when backend provisioning is pending (USER_NOT_FOUND)', () => {
    const authValue = makeAuthState({
      firebaseUser: {
        uid: 'new-uid',
        email: 'new@funcode.edu',
      } as unknown as FirebaseUser,
      user: null,
      error: {
        code: 'USER_NOT_FOUND',
        message: 'User profile not found',
        status: 404,
      },
    });
    mockUseAuth.mockReturnValue(authValue);

    render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/dashboard" element={<div>Dashboard Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Dashboard Route')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Account provisioning pending' }),
    ).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(
      'has not been provisioned yet',
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Check provisioning status' }),
    );
    expect(authValue.refreshProfile).toHaveBeenCalledTimes(1);
  });
});
