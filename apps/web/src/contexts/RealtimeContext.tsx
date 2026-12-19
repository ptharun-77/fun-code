import {
  AccountStatus,
  type ConnectionReadyEventPayload,
  RealtimeEventName,
  type SubmissionStatusEventPayload,
} from '@fun-code/contracts';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { getWebEnv } from '../lib/env';
import { useAuth } from './AuthContext';

export type RealtimeConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'ready'
  | 'error';

export interface RealtimeErrorState {
  code: string;
  message: string;
}

export interface SubmissionSubscriptionRequest {
  tenantId: string;
  submissionId: string;
}

export interface SubmissionSubscriptionResponse {
  ok: boolean;
  room?: string;
  code?: string;
  message?: string;
}

export type SubmissionEventListener = (
  payload: SubmissionStatusEventPayload,
) => void;

export interface RealtimeContextValue {
  status: RealtimeConnectionStatus;
  isReady: boolean;
  lastError: RealtimeErrorState | null;
  readyPayload: ConnectionReadyEventPayload | null;
  subscribeToSubmission: (
    request: SubmissionSubscriptionRequest,
  ) => Promise<SubmissionSubscriptionResponse>;
  unsubscribeFromSubmission: (
    request: SubmissionSubscriptionRequest,
  ) => Promise<SubmissionSubscriptionResponse>;
  onSubmissionStatus: (listener: SubmissionEventListener) => () => void;
  onSubmissionResult: (listener: SubmissionEventListener) => () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

const ACK_TIMEOUT_MS = 5000;
const RECONNECTION_ATTEMPTS = 8;
const RECONNECTION_DELAY_MS = 1000;
const RECONNECTION_DELAY_MAX_MS = 30000;
const RECONNECTION_JITTER = 0.5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAuthConnectError(err: Error): boolean {
  return /\b(401|unauthorized|jwt|token|auth)\b/i.test(err.message);
}

function normalizeAckResponse(
  raw: unknown,
  fallbackCode: string,
  fallbackMessage: string,
): SubmissionSubscriptionResponse {
  if (!isRecord(raw) || typeof raw['ok'] !== 'boolean') {
    return {
      ok: false,
      code: fallbackCode,
      message: fallbackMessage,
    };
  }

  return {
    ok: raw['ok'],
    room: typeof raw['room'] === 'string' ? raw['room'] : undefined,
    code: typeof raw['code'] === 'string' ? raw['code'] : undefined,
    message: typeof raw['message'] === 'string' ? raw['message'] : undefined,
  };
}

export function RealtimeProvider({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  const { firebaseUser, user, loading } = useAuth();

  const [status, setStatus] = useState<RealtimeConnectionStatus>('disconnected');
  const [lastError, setLastError] = useState<RealtimeErrorState | null>(null);
  const [readyPayload, setReadyPayload] =
    useState<ConnectionReadyEventPayload | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const statusRef = useRef<RealtimeConnectionStatus>('disconnected');
  statusRef.current = status;

  const firebaseUserRef = useRef(firebaseUser);
  firebaseUserRef.current = firebaseUser;

  const statusListenersRef = useRef<Set<SubmissionEventListener>>(new Set());
  const resultListenersRef = useRef<Set<SubmissionEventListener>>(new Set());

  const activeUserId =
    !loading &&
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE
      ? firebaseUser.uid
      : null;

  useEffect(() => {
    if (!activeUserId || !firebaseUserRef.current) {
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setStatus('disconnected');
      setLastError(null);
      setReadyPayload(null);
      return;
    }

    let disposed = false;
    let permanentAuthFailure = false;
    let forceNextTokenRefresh = false;
    let authRefreshAttempted = false;
    const currentFirebaseUser = firebaseUserRef.current;

    setStatus('connecting');
    setLastError(null);
    setReadyPayload(null);

    const { wsUrl } = getWebEnv();

    const socket = io(wsUrl, {
      autoConnect: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: RECONNECTION_ATTEMPTS,
      reconnectionDelay: RECONNECTION_DELAY_MS,
      reconnectionDelayMax: RECONNECTION_DELAY_MAX_MS,
      randomizationFactor: RECONNECTION_JITTER,
      auth: (callback: (data: Record<string, unknown>) => void) => {
        const fbUser = firebaseUserRef.current ?? currentFirebaseUser;
        const shouldForceRefresh = forceNextTokenRefresh;
        forceNextTokenRefresh = false;
        void fbUser
          .getIdToken(shouldForceRefresh)
          .then((token) => {
            if (disposed) {
              return;
            }
            callback({ token });
          })
          .catch((err: unknown) => {
            if (disposed) {
              return;
            }
            permanentAuthFailure = true;
            setLastError({
              code: 'AUTH_TOKEN_ERROR',
              message:
                err instanceof Error
                  ? err.message
                  : 'Failed to retrieve Firebase ID token',
            });
            setReadyPayload(null);
            setStatus('error');
            socket.io.opts.reconnection = false;
            socket.disconnect();
          });
      },
    });

    socketRef.current = socket;

    const handleConnect = (): void => {
      if (disposed) {
        return;
      }
      // Wait for CONNECTION_READY before marking the connection ready
      setStatus((prev) => (prev === 'ready' ? 'ready' : 'connected'));
    };

    const handleConnectionReady = (
      payload: ConnectionReadyEventPayload,
    ): void => {
      if (disposed) {
        return;
      }
      authRefreshAttempted = false;
      forceNextTokenRefresh = false;
      setReadyPayload(payload);
      setLastError(null);
      setStatus('ready');
    };

    const handleAuthError = (payload: unknown): void => {
      if (disposed) {
        return;
      }
      const record = isRecord(payload) ? payload : null;
      const code =
        record && typeof record['code'] === 'string'
          ? record['code']
          : 'AUTH_SOCKET_REJECTED';
      const message =
        record && typeof record['message'] === 'string'
          ? record['message']
          : 'WebSocket authentication rejected';

      const canRetryWithRefresh =
        (code === 'AUTH_TOKEN_INVALID' || code === 'AUTH_TOKEN_MISSING') &&
        !authRefreshAttempted;

      if (canRetryWithRefresh) {
        authRefreshAttempted = true;
        forceNextTokenRefresh = true;
        setLastError({ code, message });
        setReadyPayload(null);
        setStatus('connecting');
        socket.connect();
        return;
      }

      permanentAuthFailure = true;
      setLastError({ code, message });
      setReadyPayload(null);
      setStatus('error');
      socket.io.opts.reconnection = false;
      socket.disconnect();
    };

    const handleConnectError = (err: Error): void => {
      if (disposed) {
        return;
      }
      if (isAuthConnectError(err)) {
        if (!authRefreshAttempted) {
          authRefreshAttempted = true;
          forceNextTokenRefresh = true;
        } else {
          permanentAuthFailure = true;
          socket.io.opts.reconnection = false;
          socket.disconnect();
        }
      }
      setLastError({
        code: 'SOCKET_CONNECT_ERROR',
        message: err.message,
      });
      setReadyPayload(null);
      setStatus('error');
    };

    const handleDisconnect = (): void => {
      if (disposed) {
        return;
      }
      setReadyPayload(null);
      if (!permanentAuthFailure) {
        setStatus('disconnected');
      }
    };

    const handleSubmissionStatus = (
      payload: SubmissionStatusEventPayload,
    ): void => {
      if (disposed || socketRef.current !== socket) {
        return;
      }
      for (const listener of statusListenersRef.current) {
        listener(payload);
      }
    };

    const handleSubmissionResult = (
      payload: SubmissionStatusEventPayload,
    ): void => {
      if (disposed || socketRef.current !== socket) {
        return;
      }
      for (const listener of resultListenersRef.current) {
        listener(payload);
      }
    };

    socket.on('connect', handleConnect);
    socket.on(RealtimeEventName.CONNECTION_READY, handleConnectionReady);
    socket.on('auth:error', handleAuthError);
    socket.on('connect_error', handleConnectError);
    socket.on('disconnect', handleDisconnect);
    socket.on(RealtimeEventName.SUBMISSION_STATUS, handleSubmissionStatus);
    socket.on(RealtimeEventName.SUBMISSION_RESULT, handleSubmissionResult);

    return () => {
      disposed = true;
      socket.removeAllListeners();
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setReadyPayload(null);
      setStatus('disconnected');
    };
  }, [activeUserId]);

  useEffect(() => {
    const statusListeners = statusListenersRef.current;
    const resultListeners = resultListenersRef.current;
    return () => {
      statusListeners.clear();
      resultListeners.clear();
    };
  }, []);

  const emitSubscriptionEvent = useCallback(
    (
      eventName: 'submission:subscribe' | 'submission:unsubscribe',
      request: SubmissionSubscriptionRequest,
    ): Promise<SubmissionSubscriptionResponse> => {
      const socket = socketRef.current;
      if (!socket || statusRef.current !== 'ready') {
        return Promise.resolve({
          ok: false,
          code: 'SOCKET_NOT_READY',
          message: 'Realtime connection is not ready',
        });
      }

      const tenantId = request.tenantId.trim();
      const submissionId = request.submissionId.trim();
      if (!tenantId || !submissionId) {
        return Promise.resolve({
          ok: false,
          code: 'INVALID_SUBSCRIPTION_TARGET',
          message: 'Valid tenantId and submissionId are required',
        });
      }

      return new Promise<SubmissionSubscriptionResponse>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          resolve({
            ok: false,
            code: 'SUBSCRIPTION_TIMEOUT',
            message: 'Submission subscription acknowledgement timed out',
          });
        }, ACK_TIMEOUT_MS);

        socket.emit(
          eventName,
          { tenantId, submissionId },
          (ack: unknown) => {
            if (settled) {
              return;
            }
            settled = true;
            clearTimeout(timer);
            resolve(
              normalizeAckResponse(
                ack,
                'SUBSCRIPTION_FAILED',
                'Submission subscription failed',
              ),
            );
          },
        );
      });
    },
    [],
  );

  const subscribeToSubmission = useCallback(
    (request: SubmissionSubscriptionRequest) =>
      emitSubscriptionEvent('submission:subscribe', request),
    [emitSubscriptionEvent],
  );

  const unsubscribeFromSubmission = useCallback(
    (request: SubmissionSubscriptionRequest) =>
      emitSubscriptionEvent('submission:unsubscribe', request),
    [emitSubscriptionEvent],
  );

  const onSubmissionStatus = useCallback(
    (listener: SubmissionEventListener): (() => void) => {
      statusListenersRef.current.add(listener);
      return () => {
        statusListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const onSubmissionResult = useCallback(
    (listener: SubmissionEventListener): (() => void) => {
      resultListenersRef.current.add(listener);
      return () => {
        resultListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const value = useMemo<RealtimeContextValue>(
    () => ({
      status,
      isReady: status === 'ready',
      lastError,
      readyPayload,
      subscribeToSubmission,
      unsubscribeFromSubmission,
      onSubmissionStatus,
      onSubmissionResult,
    }),
    [
      status,
      lastError,
      readyPayload,
      subscribeToSubmission,
      unsubscribeFromSubmission,
      onSubmissionStatus,
      onSubmissionResult,
    ],
  );

  return (
    <RealtimeContext.Provider value={value}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used within a RealtimeProvider');
  }
  return ctx;
}
