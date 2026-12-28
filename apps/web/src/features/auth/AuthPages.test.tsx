// @vitest-environment jsdom

import { AccountStatus, Role, type User } from '@fun-code/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FirebaseError } from 'firebase/app';
import type { Auth, User as FirebaseUser, UserCredential } from 'firebase/auth';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import type { ToastContextValue } from '../../contexts/ToastContext';

const firebaseMocks = vi.hoisted(() => {
  const setCustomParameters = vi.fn();
  class MockGoogleAuthProvider {
    setCustomParameters = setCustomParameters;
  }
  return {
    mockAuth: { name: 'mock-auth' } as unknown as Auth,
    MockGoogleAuthProvider,
    setCustomParameters,
    signInWithEmailAndPassword: vi.fn<
      (auth: Auth, email: string, password: string) => Promise<UserCredential>
    >(),
    signInWithPopup: vi.fn<
      (auth: Auth, provider: unknown) => Promise<UserCredential>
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
  };
});

const mockUseAuth = vi.fn<() => AuthContextValue>();
const mockUseToast = vi.fn<() => ToastContextValue>();

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: firebaseMocks.MockGoogleAuthProvider,
  signInWithEmailAndPassword: firebaseMocks.signInWithEmailAndPassword,
  signInWithPopup: firebaseMocks.signInWithPopup,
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

import { AcceptInvitePage } from './AcceptInvitePage';
import {
  type InvitationService,
  unconfiguredInvitationService,
} from './invitationService';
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

  it('triggers Google signInWithPopup without simulating login success until AuthContext verifies user', async () => {
    firebaseMocks.signInWithPopup.mockResolvedValueOnce({
      user: { uid: 'google-uid', email: 'vandana@funcode.edu' } as unknown as FirebaseUser,
    } as UserCredential);

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard" element={<div>Dashboard Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Continue with Google' }),
    );

    await waitFor(() => {
      expect(firebaseMocks.signInWithPopup).toHaveBeenCalledTimes(1);
    });
    expect(firebaseMocks.setCustomParameters).toHaveBeenCalledWith({
      prompt: 'select_account',
    });
    expect(screen.queryByText('Dashboard Route')).toBeNull();
  });

  it('handles Google popup closed, blocked, cancelled, and network errors cleanly', async () => {
    const cases: readonly { code: string; expected: string }[] = [
      {
        code: 'auth/popup-closed-by-user',
        expected: 'Google sign-in was closed before completing. Please try again.',
      },
      {
        code: 'auth/popup-blocked',
        expected: 'Your browser blocked the sign-in popup.',
      },
      {
        code: 'auth/cancelled-popup-request',
        expected: 'Google sign-in was cancelled because another sign-in request started.',
      },
      {
        code: 'auth/account-exists-with-different-credential',
        expected:
          'An account already exists with this email using a different sign-in method.',
      },
      {
        code: 'auth/network-request-failed',
        expected: 'Network error. Check your connection and try again.',
      },
    ];

    for (const testCase of cases) {
      firebaseMocks.signInWithPopup.mockRejectedValueOnce(
        new FirebaseError(testCase.code, testCase.code),
      );

      render(
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>,
      );

      fireEvent.click(
        screen.getByRole('button', { name: 'Continue with Google' }),
      );

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(testCase.expected);
      cleanup();
    }
  });

  it('shows clear access message on LoginPage when Google-authenticated user has USER_NOT_FOUND', () => {
    const authValue = makeAuthState({
      firebaseUser: {
        uid: 'google-uid',
        email: 'unprovisioned@funcode.edu',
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
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard" element={<div>Dashboard Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Dashboard Route')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain(
      'has not been provisioned yet',
    );
    expect(
      screen.getByRole('button', { name: 'Retry profile sync' }),
    ).toBeTruthy();
  });

  it('prevents duplicate clicks and disables Forgot password while Google Sign-In is pending', async () => {
    let resolvePopup: ((value: UserCredential) => void) | undefined;
    firebaseMocks.signInWithPopup.mockImplementationOnce(
      () =>
        new Promise<UserCredential>((resolve) => {
          resolvePopup = resolve;
        }),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>,
    );

    const googleButton = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Continue with Google',
    });
    const signInButton = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Sign in',
    });
    const forgotButton = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Forgot password?',
    });

    fireEvent.click(googleButton);

    await waitFor(() => {
      expect(googleButton.disabled).toBe(true);
      expect(signInButton.disabled).toBe(true);
      expect(forgotButton.disabled).toBe(true);
    });

    fireEvent.click(googleButton);
    expect(firebaseMocks.signInWithPopup).toHaveBeenCalledTimes(1);

    resolvePopup?.({
      user: { uid: 'google-uid' } as unknown as FirebaseUser,
    } as UserCredential);

    await waitFor(() => {
      expect(googleButton.disabled).toBe(false);
    });
  });

  it('handles password reset success and failure cleanly', async () => {
    const toastState = makeToastState();
    mockUseToast.mockReturnValue(toastState);

    firebaseMocks.sendPasswordResetEmail.mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'student@funcode.edu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));

    await waitFor(() => {
      expect(firebaseMocks.sendPasswordResetEmail).toHaveBeenCalledWith(
        firebaseMocks.mockAuth,
        'student@funcode.edu',
      );
    });
    expect(screen.getByRole('status').textContent).toContain(
      'Password reset instructions have been sent',
    );
    expect(toastState.success).toHaveBeenCalledTimes(1);

    firebaseMocks.sendPasswordResetEmail.mockRejectedValueOnce(
      new FirebaseError('auth/too-many-requests', 'Too many requests'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      'Too many attempts. Please wait a moment and try again.',
    );
    expect(toastState.error).toHaveBeenCalledTimes(1);
  });

  it('shows clear status messages and blocks redirect when account status is SUSPENDED or LOCKED', () => {
    const statuses: readonly { status: AccountStatus; expectedTitle: string }[] = [
      { status: AccountStatus.SUSPENDED, expectedTitle: 'Account suspended' },
      { status: AccountStatus.LOCKED, expectedTitle: 'Account locked' },
    ];

    for (const testCase of statuses) {
      mockUseAuth.mockReturnValue(
        makeAuthState({
          firebaseUser: { uid: 'uid-1' } as unknown as FirebaseUser,
          user: {
            ...makeActiveUser(),
            status: testCase.status,
          },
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

      expect(screen.queryByText('Dashboard Route')).toBeNull();
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain(testCase.expectedTitle);
      cleanup();
    }
  });

  it('handles INVITED, DELETED statuses, disabled Firebase user, sign out, and post-login redirect to state.from', async () => {
    const extraStatuses: readonly { status: AccountStatus; expectedTitle: string }[] = [
      { status: AccountStatus.INVITED, expectedTitle: 'Invitation pending activation' },
      { status: AccountStatus.DELETED, expectedTitle: 'Account unavailable' },
    ];

    for (const testCase of extraStatuses) {
      const authState = makeAuthState({
        firebaseUser: { uid: 'uid-1' } as unknown as FirebaseUser,
        user: {
          ...makeActiveUser(),
          status: testCase.status,
        },
      });
      mockUseAuth.mockReturnValue(authState);

      render(
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>,
      );

      expect(screen.getByRole('alert').textContent).toContain(testCase.expectedTitle);
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(authState.signOut).toHaveBeenCalledTimes(1);
      cleanup();
    }

    mockUseAuth.mockReturnValue(makeAuthState());
    firebaseMocks.signInWithEmailAndPassword.mockRejectedValueOnce(
      new FirebaseError('auth/user-disabled', 'Disabled'),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <LoginPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'disabled@funcode.edu' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'This account has been disabled.',
    );
    cleanup();

    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: { uid: 'uid-1' } as unknown as FirebaseUser,
        user: makeActiveUser(),
      }),
    );

    render(
      <MemoryRouter
        initialEntries={[
          { pathname: '/login', state: { from: { pathname: '/invite/tok-123' } } },
        ]}
      >
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/invite/:token" element={<div>Invite Return Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Invite Return Route')).toBeTruthy();
  });

  it('renders unconfigured invitation boundary cleanly without fabricating success', async () => {
    render(
      <MemoryRouter initialEntries={['/invite/raw-secret-token']}>
        <Routes>
          <Route
            path="/invite/:token"
            element={
              <AcceptInvitePage
                invitationService={unconfiguredInvitationService}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Invitation service unavailable');
    expect(document.body.textContent).not.toContain('raw-secret-token');
  });

  it('renders invalid, expired, and already_accepted invitation states from service boundary', async () => {
    const cases: readonly {
      status: 'invalid' | 'expired' | 'already_accepted';
      expectedHeading: string;
      message: string;
    }[] = [
      {
        status: 'invalid',
        expectedHeading: 'Invalid invitation',
        message: 'Token is not recognized.',
      },
      {
        status: 'expired',
        expectedHeading: 'Invitation expired',
        message: 'This invitation link expired 2 days ago.',
      },
      {
        status: 'already_accepted',
        expectedHeading: 'Invitation already accepted',
        message: 'This invitation has already been used.',
      },
    ];

    for (const testCase of cases) {
      const service: InvitationService = {
        previewInvitation: vi.fn().mockResolvedValue({
          status: testCase.status,
          message: testCase.message,
        }),
        acceptInvitation: vi.fn(),
      };

      render(
        <MemoryRouter initialEntries={['/invite/tok-abc']}>
          <Routes>
            <Route
              path="/invite/:token"
              element={<AcceptInvitePage invitationService={service} />}
            />
          </Routes>
        </MemoryRouter>,
      );

      expect(await screen.findByText(testCase.expectedHeading)).toBeTruthy();
      expect(screen.getByText(testCase.message)).toBeTruthy();
      cleanup();
    }
  });

  it('handles unauthenticated, wrong_email, unverified email, and successful acceptance with refreshProfile', async () => {
    const acceptInvitationMock = vi.fn().mockResolvedValue({
      status: 'accepted',
      activatedAt: '2026-12-26T10:00:00.000Z',
      membership: {
        id: 'mem-1',
        tenantId: 'nit-campus',
        userId: 'uid-1',
        role: Role.STUDENT,
        status: AccountStatus.ACTIVE,
        createdAt: '2026-12-26T10:00:00.000Z',
        updatedAt: '2026-12-26T10:00:00.000Z',
      },
    });
    const previewService: InvitationService = {
      previewInvitation: vi.fn().mockResolvedValue({
        status: 'valid',
        invitation: {
          tenantId: 'nit-campus',
          tenantName: 'NIT Campus',
          role: Role.STUDENT,
          invitedEmail: 'vandana@funcode.edu',
        },
      }),
      acceptInvitation: acceptInvitationMock,
    };

    // 1. Unauthenticated visitor sees Sign in / Create account links
    mockUseAuth.mockReturnValue(makeAuthState({ firebaseUser: null }));
    render(
      <MemoryRouter initialEntries={['/invite/tok-valid']}>
        <Routes>
          <Route
            path="/invite/:token"
            element={<AcceptInvitePage invitationService={previewService} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('NIT Campus')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Sign in to accept' }).getAttribute('href'),
    ).toBe('/login');
    cleanup();

    // 2. Wrong email signed in
    const wrongEmailAuth = makeAuthState({
      firebaseUser: {
        uid: 'uid-2',
        email: 'other@funcode.edu',
        emailVerified: true,
        getIdToken: vi.fn().mockResolvedValue('fb-token'),
      } as unknown as FirebaseUser,
    });
    mockUseAuth.mockReturnValue(wrongEmailAuth);

    render(
      <MemoryRouter initialEntries={['/invite/tok-valid']}>
        <Routes>
          <Route
            path="/invite/:token"
            element={<AcceptInvitePage invitationService={previewService} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Wrong account signed in')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Sign out & switch account' }),
    );
    expect(wrongEmailAuth.signOut).toHaveBeenCalledTimes(1);
    cleanup();

    // 3. Matching email with unverified notice + successful acceptance -> refreshProfile
    const matchingAuth = makeAuthState({
      firebaseUser: {
        uid: 'uid-1',
        email: 'vandana@funcode.edu',
        emailVerified: false,
        getIdToken: vi.fn().mockResolvedValue('fb-id-token'),
      } as unknown as FirebaseUser,
    });
    mockUseAuth.mockReturnValue(matchingAuth);

    render(
      <MemoryRouter initialEntries={['/invite/tok-valid']}>
        <Routes>
          <Route
            path="/invite/:token"
            element={<AcceptInvitePage invitationService={previewService} />}
          />
          <Route path="/dashboard" element={<div>Dashboard Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/is not verified yet/i),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await waitFor(() => {
      expect(acceptInvitationMock).toHaveBeenCalledWith(
        expect.objectContaining({
          token: 'tok-valid',
          idToken: 'fb-id-token',
        }),
      );
      expect(matchingAuth.refreshProfile).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByText('Invitation accepted')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Continue to dashboard' }),
    );
    expect(await screen.findByText('Dashboard Route')).toBeTruthy();
  });

  it('surfaces backend wrong_email / error acceptance failures without calling refreshProfile', async () => {
    const failingService: InvitationService = {
      previewInvitation: vi.fn().mockResolvedValue({
        status: 'valid',
        invitation: {
          tenantId: 'nit-campus',
          tenantName: 'NIT Campus',
          role: Role.STUDENT,
        },
      }),
      acceptInvitation: vi.fn().mockResolvedValue({
        status: 'wrong_email',
        message: 'Authenticated email does not match the invitation target.',
      }),
    };

    const authState = makeAuthState({
      firebaseUser: {
        uid: 'uid-1',
        email: 'vandana@funcode.edu',
        emailVerified: true,
        getIdToken: vi.fn().mockResolvedValue('fb-id-token'),
      } as unknown as FirebaseUser,
    });
    mockUseAuth.mockReturnValue(authState);

    render(
      <MemoryRouter initialEntries={['/invite/tok-mismatch']}>
        <Routes>
          <Route
            path="/invite/:token"
            element={<AcceptInvitePage invitationService={failingService} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    const acceptButton = await screen.findByRole('button', {
      name: 'Accept invitation',
    });
    fireEvent.click(acceptButton);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      'Signed-in email does not match invitation',
    );
    expect(authState.refreshProfile).not.toHaveBeenCalled();
  });
});
