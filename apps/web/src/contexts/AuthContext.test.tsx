// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { AccountStatus, Role, type Membership, type User } from '@fun-code/contracts';
import type { FirebaseApp } from 'firebase/app';
import type { Auth, User as FirebaseUser } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';

type AuthStateNextCallback = (user: FirebaseUser | null) => void;
type AuthStateErrorCallback = (error: Error) => void;

const firebaseMockState = vi.hoisted(() => ({
  apps: [] as FirebaseApp[],
  mockApp: { name: '[DEFAULT]', options: {} } as unknown as FirebaseApp,
  mockAuth: { name: 'mock-auth' } as unknown as Auth,
  mockFirestore: { type: 'firestore' } as unknown as Firestore,
  authStateCallbacks: [] as Array<{
    next: AuthStateNextCallback;
    error?: AuthStateErrorCallback;
  }>,
  initializeApp: vi.fn<(config: Record<string, unknown>) => FirebaseApp>(),
  getApps: vi.fn<() => FirebaseApp[]>(),
  getApp: vi.fn<() => FirebaseApp>(),
  getAuth: vi.fn<(app: FirebaseApp) => Auth>(),
  connectAuthEmulator: vi.fn<(auth: Auth, url: string, opts?: unknown) => void>(),
  onAuthStateChanged: vi.fn<
    (auth: Auth, next: AuthStateNextCallback, error?: AuthStateErrorCallback) => () => void
  >(),
  signOut: vi.fn<(auth: Auth) => Promise<void>>(),
  getFirestore: vi.fn<(app: FirebaseApp) => Firestore>(),
  connectFirestoreEmulator: vi.fn<(db: Firestore, host: string, port: number) => void>(),
}));

vi.mock('firebase/app', () => ({
  initializeApp: firebaseMockState.initializeApp,
  getApps: firebaseMockState.getApps,
  getApp: firebaseMockState.getApp,
}));

vi.mock('firebase/auth', () => ({
  getAuth: firebaseMockState.getAuth,
  connectAuthEmulator: firebaseMockState.connectAuthEmulator,
  onAuthStateChanged: firebaseMockState.onAuthStateChanged,
  signOut: firebaseMockState.signOut,
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: firebaseMockState.getFirestore,
  connectFirestoreEmulator: firebaseMockState.connectFirestoreEmulator,
}));

import {
  getFirebaseApp,
  getFirebaseAuth,
  getFirebaseFirestore,
  resetFirebaseEmulatorStateForTest,
} from '../lib/firebase';
import { AuthProvider, useAuth } from './AuthContext';

function createMockFirebaseUser(overrides?: {
  uid?: string;
  email?: string;
  getIdToken?: (forceRefresh?: boolean) => Promise<string>;
}): FirebaseUser {
  return {
    uid: overrides?.uid ?? 'firebase-uid-1',
    email: overrides?.email ?? 'student@example.edu',
    getIdToken:
      overrides?.getIdToken ??
      vi.fn<(forceRefresh?: boolean) => Promise<string>>().mockResolvedValue('mock-id-token'),
  } as unknown as FirebaseUser;
}

const sampleBackendUser: User = {
  id: 'firebase-uid-1',
  email: 'student@example.edu',
  displayName: 'Ada Lovelace',
  status: AccountStatus.ACTIVE,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const sampleMemberships: Membership[] = [
  {
    id: 'tenant-1_firebase-uid-1',
    tenantId: 'tenant-1',
    userId: 'firebase-uid-1',
    role: Role.STUDENT,
    status: AccountStatus.ACTIVE,
    joinedAt: '2026-01-01T00:00:00.000Z',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

function AuthProbe() {
  const { firebaseUser, user, memberships, loading, error, refreshProfile, signOut } = useAuth();
  return (
    <div>
      <div data-testid="loading">{String(loading)}</div>
      <div data-testid="fb-uid">{firebaseUser?.uid ?? 'null'}</div>
      <div data-testid="user-email">{user?.email ?? 'null'}</div>
      <div data-testid="memberships-count">{String(memberships.length)}</div>
      <div data-testid="error-code">{error?.code ?? 'none'}</div>
      <div data-testid="error-status">{error?.status !== undefined ? String(error.status) : 'none'}</div>
      <div data-testid="error-message">{error?.message ?? 'none'}</div>
      <button
        type="button"
        onClick={() => {
          void refreshProfile();
        }}
      >
        Refresh
      </button>
      <button
        type="button"
        onClick={() => {
          void signOut();
        }}
      >
        SignOut
      </button>
    </div>
  );
}

describe('Firebase initialization and AuthContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetFirebaseEmulatorStateForTest();
    firebaseMockState.apps = [];
    firebaseMockState.authStateCallbacks = [];

    firebaseMockState.getApps.mockImplementation(() => firebaseMockState.apps);
    firebaseMockState.getApp.mockImplementation(() => firebaseMockState.mockApp);
    firebaseMockState.initializeApp.mockImplementation(() => {
      firebaseMockState.apps = [firebaseMockState.mockApp];
      return firebaseMockState.mockApp;
    });
    firebaseMockState.getAuth.mockImplementation(() => firebaseMockState.mockAuth);
    firebaseMockState.getFirestore.mockImplementation(() => firebaseMockState.mockFirestore);
    firebaseMockState.signOut.mockResolvedValue(undefined);
    firebaseMockState.onAuthStateChanged.mockImplementation((_auth, next, error) => {
      const entry = { next, error };
      firebaseMockState.authStateCallbacks.push(entry);
      return () => {
        firebaseMockState.authStateCallbacks = firebaseMockState.authStateCallbacks.filter(
          (cb) => cb !== entry,
        );
      };
    });

    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:4000');
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-api-key');
    vi.stubEnv('VITE_FIREBASE_AUTH_DOMAIN', 'fun-code-dev.firebaseapp.com');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'fun-code-dev');
    vi.stubEnv('VITE_FIREBASE_STORAGE_BUCKET', 'fun-code-dev.appspot.com');
    vi.stubEnv('VITE_FIREBASE_MESSAGING_SENDER_ID', '123456789');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123456789:web:abcdef');
    vi.stubEnv('VITE_USE_FIREBASE_EMULATOR', 'false');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reuses existing Firebase app and skips emulators when VITE_USE_FIREBASE_EMULATOR=false', () => {
    const app1 = getFirebaseApp();
    const app2 = getFirebaseApp();

    expect(app1).toBe(firebaseMockState.mockApp);
    expect(app2).toBe(firebaseMockState.mockApp);
    expect(firebaseMockState.initializeApp).toHaveBeenCalledTimes(1);
    expect(firebaseMockState.getApp).toHaveBeenCalledTimes(1);

    getFirebaseAuth();
    getFirebaseFirestore();

    expect(firebaseMockState.connectAuthEmulator).not.toHaveBeenCalled();
    expect(firebaseMockState.connectFirestoreEmulator).not.toHaveBeenCalled();
  });

  it('connects Auth and Firestore emulators once when VITE_USE_FIREBASE_EMULATOR=true', () => {
    vi.stubEnv('VITE_USE_FIREBASE_EMULATOR', 'true');
    vi.stubEnv('VITE_FIREBASE_AUTH_EMULATOR_HOST', 'http://127.0.0.1:9099');
    vi.stubEnv('VITE_FIRESTORE_EMULATOR_HOST', '127.0.0.1:8080');

    getFirebaseAuth();
    getFirebaseAuth();
    getFirebaseFirestore();
    getFirebaseFirestore();

    expect(firebaseMockState.connectAuthEmulator).toHaveBeenCalledTimes(1);
    expect(firebaseMockState.connectAuthEmulator).toHaveBeenCalledWith(
      firebaseMockState.mockAuth,
      'http://127.0.0.1:9099',
      { disableWarnings: true },
    );
    expect(firebaseMockState.connectFirestoreEmulator).toHaveBeenCalledTimes(1);
    expect(firebaseMockState.connectFirestoreEmulator).toHaveBeenCalledWith(
      firebaseMockState.mockFirestore,
      '127.0.0.1',
      8080,
    );
  });

  it('handles unauthenticated state without calling /api/v1/me', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    expect(screen.getByTestId('loading').textContent).toBe('true');

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(null);
    });

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(screen.getByTestId('fb-uid').textContent).toBe('null');
    expect(screen.getByTestId('user-email').textContent).toBe('null');
    expect(screen.getByTestId('memberships-count').textContent).toBe('0');
    expect(screen.getByTestId('error-code').textContent).toBe('none');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads backend user and memberships on successful Firebase auth', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValue('firebase-jwt-token');
    const fbUser = createMockFirebaseUser({ getIdToken });

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          user: sampleBackendUser,
          memberships: sampleMemberships,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(fbUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(getIdToken).toHaveBeenCalledWith(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/v1/me');
    expect(init.headers).toEqual({
      Authorization: 'Bearer firebase-jwt-token',
      Accept: 'application/json',
    });

    expect(screen.getByTestId('fb-uid').textContent).toBe('firebase-uid-1');
    expect(screen.getByTestId('user-email').textContent).toBe('student@example.edu');
    expect(screen.getByTestId('memberships-count').textContent).toBe('1');
    expect(screen.getByTestId('error-code').textContent).toBe('none');
  });

  it('retries 401 once with forced token refresh and surfaces error if 401 persists', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValueOnce('stale-token')
      .mockResolvedValueOnce('refreshed-token');
    const fbUser = createMockFirebaseUser({ getIdToken });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 'AUTH_INVALID_TOKEN', message: 'Token expired', requestId: 'r1' }),
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 'AUTH_REVOKED', message: 'Session revoked', requestId: 'r2' }),
          { status: 401 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(fbUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(getIdToken).toHaveBeenNthCalledWith(1, false);
    expect(getIdToken).toHaveBeenNthCalledWith(2, true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('user-email').textContent).toBe('null');
    expect(screen.getByTestId('error-code').textContent).toBe('AUTH_REVOKED');
    expect(screen.getByTestId('error-status').textContent).toBe('401');
  });

  it('surfaces API 403 forbidden errors without retrying token refresh', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValue('valid-token');
    const fbUser = createMockFirebaseUser({ getIdToken });

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 'ACCOUNT_SUSPENDED',
          message: 'User account is suspended',
          requestId: 'r3',
        }),
        { status: 403 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(fbUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('user-email').textContent).toBe('null');
    expect(screen.getByTestId('error-code').textContent).toBe('ACCOUNT_SUSPENDED');
    expect(screen.getByTestId('error-status').textContent).toBe('403');
  });

  it('surfaces NETWORK_ERROR and does not sign out on network failure', async () => {
    const fbUser = createMockFirebaseUser();
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(fbUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(screen.getByTestId('error-code').textContent).toBe('NETWORK_ERROR');
    expect(screen.getByTestId('fb-uid').textContent).toBe('firebase-uid-1');
    expect(firebaseMockState.signOut).not.toHaveBeenCalled();
  });

  it('refreshes profile with forced token refresh and supports sign-out', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValueOnce('initial-token')
      .mockResolvedValueOnce('forced-refresh-token');
    const fbUser = createMockFirebaseUser({ getIdToken });

    const updatedUser: User = {
      ...sampleBackendUser,
      email: 'updated@example.edu',
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: sampleBackendUser, memberships: sampleMemberships }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: updatedUser, memberships: sampleMemberships }), {
          status: 200,
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(fbUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('user-email').textContent).toBe('student@example.edu');
    });

    act(() => {
      screen.getByText('Refresh').click();
    });

    await waitFor(() => {
      expect(screen.getByTestId('user-email').textContent).toBe('updated@example.edu');
    });

    expect(getIdToken).toHaveBeenNthCalledWith(2, true);

    act(() => {
      screen.getByText('SignOut').click();
    });

    await waitFor(() => {
      expect(firebaseMockState.signOut).toHaveBeenCalledWith(firebaseMockState.mockAuth);
      expect(screen.getByTestId('fb-uid').textContent).toBe('null');
    });
    expect(screen.getByTestId('user-email').textContent).toBe('null');
    expect(screen.getByTestId('memberships-count').textContent).toBe('0');
  });

  it('aborts in-flight profile fetch when unmounted', () => {
    const fbUser = createMockFirebaseUser();
    let capturedSignal: AbortSignal | undefined;

    const fetchMock = vi.fn<typeof fetch>().mockImplementation((_input, init) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {
        // Keep pending until unmount aborts
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(fbUser);
    });

    return waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }).then(() => {
      expect(capturedSignal?.aborted).toBe(false);
      unmount();
      expect(capturedSignal?.aborted).toBe(true);
    });
  });

  it('clears User A profile and memberships immediately when switching to User B whose profile fetch fails', async () => {
    const userA = createMockFirebaseUser({ uid: 'user-a-uid', email: 'user-a@example.edu' });
    const userB = createMockFirebaseUser({ uid: 'user-b-uid', email: 'user-b@example.edu' });

    let rejectUserB!: (reason?: unknown) => void;
    const userBPendingFetch = new Promise<Response>((_resolve, reject) => {
      rejectUserB = reject;
    });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: sampleBackendUser,
            memberships: sampleMemberships,
          }),
          { status: 200 },
        ),
      )
      .mockReturnValueOnce(userBPendingFetch);
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(userA);
    });

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(screen.getByTestId('user-email').textContent).toBe('student@example.edu');
    expect(screen.getByTestId('memberships-count').textContent).toBe('1');

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(userB);
    });

    // Stale User A data must be cleared immediately while User B is loading
    expect(screen.getByTestId('loading').textContent).toBe('true');
    expect(screen.getByTestId('fb-uid').textContent).toBe('user-b-uid');
    expect(screen.getByTestId('user-email').textContent).toBe('null');
    expect(screen.getByTestId('memberships-count').textContent).toBe('0');
    expect(screen.getByTestId('error-code').textContent).toBe('none');

    rejectUserB(new TypeError('Network failure for User B'));

    await waitFor(() => {
      expect(screen.getByTestId('loading').textContent).toBe('false');
    });

    expect(screen.getByTestId('user-email').textContent).toBe('null');
    expect(screen.getByTestId('memberships-count').textContent).toBe('0');
    expect(screen.getByTestId('error-code').textContent).toBe('NETWORK_ERROR');
    expect(firebaseMockState.signOut).not.toHaveBeenCalled();
  });

  it('clears stale profile and memberships when onAuthStateChanged reports an error', async () => {
    const fbUser = createMockFirebaseUser();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user: sampleBackendUser,
          memberships: sampleMemberships,
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.next(fbUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('user-email').textContent).toBe('student@example.edu');
    });

    act(() => {
      firebaseMockState.authStateCallbacks[0]?.error?.(new Error('Auth observer failure'));
    });

    expect(screen.getByTestId('loading').textContent).toBe('false');
    expect(screen.getByTestId('user-email').textContent).toBe('null');
    expect(screen.getByTestId('memberships-count').textContent).toBe('0');
    expect(screen.getByTestId('error-code').textContent).toBe('FIREBASE_AUTH_ERROR');
  });
});
