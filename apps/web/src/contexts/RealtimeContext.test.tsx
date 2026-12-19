// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import {
  AccountStatus,
  RealtimeEventName,
  SubmissionStatus,
  Verdict,
  type SubmissionStatusEventPayload,
  type User,
} from '@fun-code/contracts';
import type { User as FirebaseUser } from 'firebase/auth';
import type { AuthContextValue } from './AuthContext';

type EventHandler = (...args: unknown[]) => void;

interface MockSocket {
  id: string;
  io: { opts: { reconnection?: boolean } };
  listeners: Map<string, Set<EventHandler>>;
  on: ReturnType<typeof vi.fn>;
  emit: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  removeAllListeners: ReturnType<typeof vi.fn>;
  trigger: (event: string, ...args: unknown[]) => void;
}

interface CapturedSocketCall {
  url: string;
  options: Record<string, unknown>;
  socket: MockSocket;
}

const socketMockState = vi.hoisted(() => ({
  calls: [] as CapturedSocketCall[],
  io: vi.fn<(url: string, options: Record<string, unknown>) => MockSocket>(),
}));

const mockUseAuth = vi.fn<() => AuthContextValue>();

vi.mock('socket.io-client', () => ({
  io: socketMockState.io,
}));

vi.mock('./AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

import { RealtimeProvider, useRealtime } from './RealtimeContext';

function createMockSocket(id = 'socket-1'): MockSocket {
  const listeners = new Map<string, Set<EventHandler>>();

  const socket: MockSocket = {
    id,
    io: { opts: { reconnection: true } },
    listeners,
    on: vi.fn((event: string, handler: EventHandler) => {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(handler);
      return socket;
    }),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    removeAllListeners: vi.fn(() => {
      listeners.clear();
      return socket;
    }),
    trigger: (event: string, ...args: unknown[]) => {
      const set = listeners.get(event);
      if (!set) {
        return;
      }
      for (const handler of set) {
        handler(...args);
      }
    },
  };

  return socket;
}

function makeFirebaseUser(
  uid = 'uid-1',
  getIdToken?: () => Promise<string>,
): FirebaseUser {
  return {
    uid,
    email: `${uid}@example.edu`,
    getIdToken:
      getIdToken ??
      vi.fn<() => Promise<string>>().mockResolvedValue(`token-${uid}`),
  } as unknown as FirebaseUser;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'uid-1',
    email: 'uid-1@example.edu',
    displayName: 'Test User',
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

function RealtimeProbe() {
  const { status, isReady, lastError, readyPayload } = useRealtime();
  return (
    <div>
      <div data-testid="rt-status">{status}</div>
      <div data-testid="rt-ready">{String(isReady)}</div>
      <div data-testid="rt-error-code">{lastError?.code ?? 'none'}</div>
      <div data-testid="rt-socket-id">{readyPayload?.socketId ?? 'none'}</div>
    </div>
  );
}

describe('RealtimeContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('VITE_WS_URL', 'http://localhost:3001');
    socketMockState.calls = [];
    socketMockState.io.mockImplementation((url, options) => {
      const socket = createMockSocket(`socket-${socketMockState.calls.length + 1}`);
      socketMockState.calls.push({ url, options, socket });
      return socket;
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('does not create a socket when signed out', () => {
    mockUseAuth.mockReturnValue(makeAuthState({ firebaseUser: null, user: null }));

    render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    expect(socketMockState.io).not.toHaveBeenCalled();
    expect(screen.getByTestId('rt-status').textContent).toBe('disconnected');
    expect(screen.getByTestId('rt-ready').textContent).toBe('false');
  });

  it('does not create a socket while backend profile is loading', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        loading: true,
        firebaseUser: makeFirebaseUser('uid-1'),
        user: null,
      }),
    );

    render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    expect(socketMockState.io).not.toHaveBeenCalled();
    expect(screen.getByTestId('rt-status').textContent).toBe('disconnected');
  });

  it('connects with Firebase ID token via auth callback and waits for CONNECTION_READY', async () => {
    const getIdToken = vi
      .fn<() => Promise<string>>()
      .mockResolvedValue('fresh-jwt-1');
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-1', getIdToken),
        user: makeUser(),
      }),
    );

    render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    expect(socketMockState.io).toHaveBeenCalledTimes(1);
    const call = socketMockState.calls[0];
    expect(call?.url).toBe('http://localhost:3001');
    expect(call?.options['query']).toBeUndefined();
    expect(call?.options['reconnectionAttempts']).toBe(8);

    const authCb = call?.options['auth'] as (
      cb: (data: Record<string, unknown>) => void,
    ) => void;
    const receivedAuth = await new Promise<Record<string, unknown>>((resolve) => {
      authCb(resolve);
    });
    expect(getIdToken).toHaveBeenCalledTimes(1);
    expect(receivedAuth).toEqual({ token: 'fresh-jwt-1' });

    // Transport connect alone must not mark isReady=true
    act(() => {
      call?.socket.trigger('connect');
    });
    expect(screen.getByTestId('rt-status').textContent).toBe('connected');
    expect(screen.getByTestId('rt-ready').textContent).toBe('false');

    // CONNECTION_READY marks isReady=true
    act(() => {
      call?.socket.trigger(RealtimeEventName.CONNECTION_READY, {
        socketId: 'socket-1',
        connectedAt: '2026-01-01T00:00:00.000Z',
      });
    });

    expect(screen.getByTestId('rt-status').textContent).toBe('ready');
    expect(screen.getByTestId('rt-ready').textContent).toBe('true');
    expect(screen.getByTestId('rt-socket-id').textContent).toBe('socket-1');
  });

  it('requests a fresh Firebase ID token on reconnection', async () => {
    const getIdToken = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('token-attempt-1')
      .mockResolvedValueOnce('token-attempt-2');

    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-1', getIdToken),
        user: makeUser(),
      }),
    );

    render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    const authCb = socketMockState.calls[0]?.options['auth'] as (
      cb: (data: Record<string, unknown>) => void,
    ) => void;

    const first = await new Promise<Record<string, unknown>>((resolve) => {
      authCb(resolve);
    });
    const second = await new Promise<Record<string, unknown>>((resolve) => {
      authCb(resolve);
    });

    expect(getIdToken).toHaveBeenCalledTimes(2);
    expect(first).toEqual({ token: 'token-attempt-1' });
    expect(second).toEqual({ token: 'token-attempt-2' });
  });

  it('disconnects on sign-out and recreates socket on account switch', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-a'),
        user: makeUser({ id: 'uid-a' }),
      }),
    );

    const { rerender } = render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    const socketA = socketMockState.calls[0]?.socket;
    expect(socketMockState.io).toHaveBeenCalledTimes(1);

    // Switch to User B
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-b'),
        user: makeUser({ id: 'uid-b' }),
      }),
    );

    rerender(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    expect(socketA?.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(socketA?.disconnect).toHaveBeenCalledTimes(1);
    expect(socketMockState.io).toHaveBeenCalledTimes(2);

    const socketB = socketMockState.calls[1]?.socket;

    // Sign out
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: null,
        user: null,
      }),
    );

    rerender(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    expect(socketB?.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(socketB?.disconnect).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('rt-status').textContent).toBe('disconnected');
  });

  it('disables reconnection immediately on permanent auth:error (e.g. ACCOUNT_SUSPENDED)', () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValue('token-1');
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-1', getIdToken),
        user: makeUser(),
      }),
    );

    render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    const socket = socketMockState.calls[0]?.socket;

    act(() => {
      socket?.trigger('auth:error', {
        code: 'ACCOUNT_SUSPENDED',
        message: 'User account is disabled',
      });
    });

    expect(screen.getByTestId('rt-status').textContent).toBe('error');
    expect(screen.getByTestId('rt-ready').textContent).toBe('false');
    expect(screen.getByTestId('rt-error-code').textContent).toBe('ACCOUNT_SUSPENDED');
    expect(socket?.io.opts.reconnection).toBe(false);
    expect(socket?.disconnect).toHaveBeenCalledTimes(1);
    expect(socket?.connect).not.toHaveBeenCalled();
  });

  it('forces token refresh once on AUTH_TOKEN_INVALID, keeps normal reconnects unforced, and stops on persistent revocation', async () => {
    const getIdToken = vi
      .fn<(forceRefresh?: boolean) => Promise<string>>()
      .mockResolvedValueOnce('initial-token')
      .mockResolvedValueOnce('normal-reconnect-token')
      .mockResolvedValueOnce('refreshed-token');

    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-1', getIdToken),
        user: makeUser(),
      }),
    );

    render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    const socket = socketMockState.calls[0]?.socket;
    const authCb = socketMockState.calls[0]?.options['auth'] as (
      cb: (data: Record<string, unknown>) => void,
    ) => void;

    // 1. Initial connection uses getIdToken(false)
    await new Promise<Record<string, unknown>>((resolve) => {
      authCb(resolve);
    });
    expect(getIdToken).toHaveBeenNthCalledWith(1, false);

    // 2. Non-auth connect_error + normal reconnect uses getIdToken(false)
    act(() => {
      socket?.trigger('connect_error', new Error('xhr poll error'));
    });
    await new Promise<Record<string, unknown>>((resolve) => {
      authCb(resolve);
    });
    expect(getIdToken).toHaveBeenNthCalledWith(2, false);

    // 3. First AUTH_TOKEN_INVALID triggers forced token refresh + reconnect
    act(() => {
      socket?.trigger('auth:error', {
        code: 'AUTH_TOKEN_INVALID',
        message: 'Token expired',
      });
    });
    expect(screen.getByTestId('rt-status').textContent).toBe('connecting');
    expect(socket?.connect).toHaveBeenCalledTimes(1);

    const refreshed = await new Promise<Record<string, unknown>>((resolve) => {
      authCb(resolve);
    });
    expect(getIdToken).toHaveBeenNthCalledWith(3, true);
    expect(refreshed).toEqual({ token: 'refreshed-token' });

    // 4. Second AUTH_TOKEN_INVALID (e.g. revoked token) stops reconnection permanently
    act(() => {
      socket?.trigger('auth:error', {
        code: 'AUTH_TOKEN_INVALID',
        message: 'Invalid or revoked authentication token',
      });
    });
    expect(screen.getByTestId('rt-status').textContent).toBe('error');
    expect(screen.getByTestId('rt-error-code').textContent).toBe('AUTH_TOKEN_INVALID');
    expect(socket?.io.opts.reconnection).toBe(false);
    expect(socket?.disconnect).toHaveBeenCalledTimes(1);
    expect(socket?.connect).toHaveBeenCalledTimes(1);
  });

  it('handles successful and failed submission subscription acknowledgements and listener cleanup', async () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-1'),
        user: makeUser(),
      }),
    );

    let capturedCtx!: ReturnType<typeof useRealtime>;
    function SubProbe() {
      capturedCtx = useRealtime();
      return <RealtimeProbe />;
    }

    render(
      <RealtimeProvider>
        <SubProbe />
      </RealtimeProvider>,
    );

    const socket = socketMockState.calls[0]?.socket;

    // Attempting to subscribe before CONNECTION_READY fails cleanly
    const notReadyRes = await capturedCtx.subscribeToSubmission({
      tenantId: 'tenant-1',
      submissionId: 'sub-1',
    });
    expect(notReadyRes.ok).toBe(false);
    expect(notReadyRes.code).toBe('SOCKET_NOT_READY');

    act(() => {
      socket?.trigger(RealtimeEventName.CONNECTION_READY, {
        socketId: 'socket-1',
        connectedAt: '2026-01-01T00:00:00.000Z',
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('rt-ready').textContent).toBe('true');
    });

    socket?.emit.mockImplementationOnce(
      (
        _event: string,
        _payload: unknown,
        ack: (res: unknown) => void,
      ) => {
        ack({ ok: true, room: 'submission:tenant-1:sub-1' });
      },
    );

    const subOk = await capturedCtx.subscribeToSubmission({
      tenantId: 'tenant-1',
      submissionId: 'sub-1',
    });
    expect(subOk).toEqual({ ok: true, room: 'submission:tenant-1:sub-1' });
    expect(socket?.emit).toHaveBeenCalledWith(
      'submission:subscribe',
      { tenantId: 'tenant-1', submissionId: 'sub-1' },
      expect.any(Function),
    );

    socket?.emit.mockImplementationOnce(
      (
        _event: string,
        _payload: unknown,
        ack: (res: unknown) => void,
      ) => {
        ack({ ok: false, code: 'FORBIDDEN', message: 'Not allowed' });
      },
    );

    const subDenied = await capturedCtx.subscribeToSubmission({
      tenantId: 'tenant-1',
      submissionId: 'sub-2',
    });
    expect(subDenied).toEqual({
      ok: false,
      code: 'FORBIDDEN',
      message: 'Not allowed',
    });

    socket?.emit.mockImplementationOnce(
      (
        _event: string,
        _payload: unknown,
        ack: (res: unknown) => void,
      ) => {
        ack({ ok: true, room: 'submission:tenant-1:sub-1' });
      },
    );

    const unsubOk = await capturedCtx.unsubscribeFromSubmission({
      tenantId: 'tenant-1',
      submissionId: 'sub-1',
    });
    expect(unsubOk.ok).toBe(true);

    // Status & Result listeners + cleanup
    const statusListener = vi.fn<(payload: SubmissionStatusEventPayload) => void>();
    const resultListener = vi.fn<(payload: SubmissionStatusEventPayload) => void>();

    const offStatus = capturedCtx.onSubmissionStatus(statusListener);
    const offResult = capturedCtx.onSubmissionResult(resultListener);

    const samplePayload: SubmissionStatusEventPayload = {
      submissionId: 'sub-1',
      tenantId: 'tenant-1',
      status: SubmissionStatus.COMPLETED,
      verdict: Verdict.ACCEPTED,
      updatedAt: '2026-01-01T00:00:01.000Z',
    };

    act(() => {
      socket?.trigger(RealtimeEventName.SUBMISSION_STATUS, samplePayload);
      socket?.trigger(RealtimeEventName.SUBMISSION_RESULT, samplePayload);
    });

    expect(statusListener).toHaveBeenCalledTimes(1);
    expect(resultListener).toHaveBeenCalledTimes(1);

    offStatus();
    offResult();

    act(() => {
      socket?.trigger(RealtimeEventName.SUBMISSION_STATUS, samplePayload);
      socket?.trigger(RealtimeEventName.SUBMISSION_RESULT, samplePayload);
    });

    expect(statusListener).toHaveBeenCalledTimes(1);
    expect(resultListener).toHaveBeenCalledTimes(1);
  });

  it('cleans up sockets and listeners on unmount without duplicate sockets after remount', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-1'),
        user: makeUser(),
      }),
    );

    const firstRender = render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    const firstSocket = socketMockState.calls[0]?.socket;
    expect(socketMockState.io).toHaveBeenCalledTimes(1);

    firstRender.unmount();

    expect(firstSocket?.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(firstSocket?.disconnect).toHaveBeenCalledTimes(1);
    expect(firstSocket?.listeners.size).toBe(0);

    render(
      <RealtimeProvider>
        <RealtimeProbe />
      </RealtimeProvider>,
    );

    expect(socketMockState.io).toHaveBeenCalledTimes(2);
    const secondSocket = socketMockState.calls[1]?.socket;
    expect(secondSocket?.listeners.get(RealtimeEventName.SUBMISSION_STATUS)?.size).toBe(1);
  });

  it('preserves child listeners registered in useEffect before provider socket creation', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-1'),
        user: makeUser(),
      }),
    );

    const statusListener = vi.fn<(payload: SubmissionStatusEventPayload) => void>();
    const resultListener = vi.fn<(payload: SubmissionStatusEventPayload) => void>();

    function ChildSubscriber() {
      const { onSubmissionStatus, onSubmissionResult } = useRealtime();
      useEffect(() => {
        const offStatus = onSubmissionStatus(statusListener);
        const offResult = onSubmissionResult(resultListener);
        return () => {
          offStatus();
          offResult();
        };
      }, [onSubmissionStatus, onSubmissionResult]);
      return <RealtimeProbe />;
    }

    const { unmount } = render(
      <RealtimeProvider>
        <ChildSubscriber />
      </RealtimeProvider>,
    );

    const socket = socketMockState.calls[0]?.socket;
    const payload: SubmissionStatusEventPayload = {
      submissionId: 'sub-early',
      tenantId: 'tenant-1',
      status: SubmissionStatus.COMPLETED,
      verdict: Verdict.ACCEPTED,
      updatedAt: '2026-01-01T00:00:02.000Z',
    };

    act(() => {
      socket?.trigger(RealtimeEventName.SUBMISSION_STATUS, payload);
      socket?.trigger(RealtimeEventName.SUBMISSION_RESULT, payload);
    });

    expect(statusListener).toHaveBeenCalledTimes(1);
    expect(statusListener).toHaveBeenCalledWith(payload);
    expect(resultListener).toHaveBeenCalledTimes(1);
    expect(resultListener).toHaveBeenCalledWith(payload);

    unmount();

    // After provider unmount, socket listeners are removed and consumer callbacks no longer fire
    act(() => {
      socket?.trigger(RealtimeEventName.SUBMISSION_STATUS, payload);
    });
    expect(statusListener).toHaveBeenCalledTimes(1);
  });

  it('prevents old-account socket events from reaching new-account listeners on account switch', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-a'),
        user: makeUser({ id: 'uid-a' }),
      }),
    );

    const listener = vi.fn<(payload: SubmissionStatusEventPayload) => void>();

    function ChildSubscriber() {
      const { onSubmissionStatus } = useRealtime();
      useEffect(() => onSubmissionStatus(listener), [onSubmissionStatus]);
      return <RealtimeProbe />;
    }

    const { rerender } = render(
      <RealtimeProvider>
        <ChildSubscriber />
      </RealtimeProvider>,
    );

    const socketA = socketMockState.calls[0]?.socket;
    // Capture socketA's registered handler before cleanup clears its listener map
    const socketAHandler = Array.from(
      socketA?.listeners.get(RealtimeEventName.SUBMISSION_STATUS) ?? [],
    )[0];
    expect(socketAHandler).toBeDefined();

    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: makeFirebaseUser('uid-b'),
        user: makeUser({ id: 'uid-b' }),
      }),
    );

    rerender(
      <RealtimeProvider>
        <ChildSubscriber />
      </RealtimeProvider>,
    );

    const socketB = socketMockState.calls[1]?.socket;
    expect(socketA?.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(socketA?.disconnect).toHaveBeenCalledTimes(1);

    const oldPayload: SubmissionStatusEventPayload = {
      submissionId: 'sub-old',
      tenantId: 'tenant-a',
      status: SubmissionStatus.RUNNING,
      updatedAt: '2026-01-01T00:00:03.000Z',
    };

    // Even if socketA's handler is somehow invoked late, disposed/socketRef guard blocks it
    act(() => {
      socketAHandler?.(oldPayload);
    });
    expect(listener).not.toHaveBeenCalled();

    const newPayload: SubmissionStatusEventPayload = {
      submissionId: 'sub-new',
      tenantId: 'tenant-b',
      status: SubmissionStatus.COMPLETED,
      verdict: Verdict.ACCEPTED,
      updatedAt: '2026-01-01T00:00:04.000Z',
    };

    act(() => {
      socketB?.trigger(RealtimeEventName.SUBMISSION_STATUS, newPayload);
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(newPayload);
  });
});
