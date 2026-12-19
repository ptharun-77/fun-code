import {
  AccountStatus,
  type Membership,
  Role,
  type User,
} from '@fun-code/contracts';
import {
  type User as FirebaseUser,
  onAuthStateChanged,
  signOut as firebaseSignOut,
} from 'firebase/auth';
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
import { getWebEnv } from '../lib/env';
import { getFirebaseAuth } from '../lib/firebase';

export interface MeApiResponse {
  user: User;
  memberships: Membership[];
}

export interface AuthErrorState {
  code: string;
  message: string;
  status?: number;
}

export interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  user: User | null;
  memberships: Membership[];
  loading: boolean;
  error: AuthErrorState | null;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isValidRole(value: unknown): value is Role {
  return (
    typeof value === 'string' &&
    (Object.values(Role) as string[]).includes(value)
  );
}

function isValidAccountStatus(value: unknown): value is AccountStatus {
  return (
    typeof value === 'string' &&
    (Object.values(AccountStatus) as string[]).includes(value)
  );
}

function parseMeResponse(raw: unknown): MeApiResponse {
  if (!isRecord(raw) || !isRecord(raw['user']) || !Array.isArray(raw['memberships'])) {
    throw new Error('Malformed /api/v1/me response payload');
  }

  const rawUser = raw['user'];
  if (
    typeof rawUser['id'] !== 'string' ||
    typeof rawUser['email'] !== 'string' ||
    typeof rawUser['displayName'] !== 'string' ||
    !isValidAccountStatus(rawUser['status'])
  ) {
    throw new Error('Malformed user profile in /api/v1/me response');
  }

  const user: User = {
    id: rawUser['id'],
    email: rawUser['email'],
    displayName: rawUser['displayName'],
    status: rawUser['status'],
    avatarUrl:
      typeof rawUser['avatarUrl'] === 'string' ? rawUser['avatarUrl'] : undefined,
    globalRole: isValidRole(rawUser['globalRole'])
      ? rawUser['globalRole']
      : undefined,
    defaultTenantId:
      typeof rawUser['defaultTenantId'] === 'string'
        ? rawUser['defaultTenantId']
        : undefined,
    lastLoginAt:
      typeof rawUser['lastLoginAt'] === 'string'
        ? rawUser['lastLoginAt']
        : undefined,
    createdAt:
      typeof rawUser['createdAt'] === 'string' ? rawUser['createdAt'] : '',
    updatedAt:
      typeof rawUser['updatedAt'] === 'string' ? rawUser['updatedAt'] : '',
  };

  const memberships: Membership[] = [];
  for (const item of raw['memberships']) {
    if (!isRecord(item)) {
      continue;
    }
    if (
      typeof item['id'] !== 'string' ||
      typeof item['tenantId'] !== 'string' ||
      typeof item['userId'] !== 'string' ||
      !isValidRole(item['role']) ||
      !isValidAccountStatus(item['status'])
    ) {
      continue;
    }
    memberships.push({
      id: item['id'],
      tenantId: item['tenantId'],
      userId: item['userId'],
      role: item['role'],
      status: item['status'],
      department:
        typeof item['department'] === 'string' ? item['department'] : undefined,
      invitedBy:
        typeof item['invitedBy'] === 'string' ? item['invitedBy'] : undefined,
      joinedAt:
        typeof item['joinedAt'] === 'string' ? item['joinedAt'] : undefined,
      createdAt:
        typeof item['createdAt'] === 'string' ? item['createdAt'] : '',
      updatedAt:
        typeof item['updatedAt'] === 'string' ? item['updatedAt'] : '',
    });
  }

  return { user, memberships };
}

async function parseErrorEnvelope(
  response: Response,
): Promise<AuthErrorState> {
  const defaultCode =
    response.status === 401
      ? 'AUTH_UNAUTHORIZED'
      : response.status === 403
        ? 'AUTH_FORBIDDEN'
        : 'PROFILE_FETCH_FAILED';

  try {
    const body: unknown = await response.json();
    if (isRecord(body)) {
      return {
        code: typeof body['code'] === 'string' ? body['code'] : defaultCode,
        message:
          typeof body['message'] === 'string'
            ? body['message']
            : `Profile request failed with status ${response.status}`,
        status: response.status,
      };
    }
  } catch {
    // Ignore non-JSON error bodies
  }

  return {
    code: defaultCode,
    message: `Profile request failed with status ${response.status}`,
    status: response.status,
  };
}

export interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps): ReactElement {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<AuthErrorState | null>(null);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const fetchBackendProfile = useCallback(
    async (fbUser: FirebaseUser, forceTokenRefresh: boolean): Promise<void> => {
      const seq = ++requestSeqRef.current;
      const isStale = (): boolean => !mountedRef.current || seq !== requestSeqRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const { apiBaseUrl } = getWebEnv();
      const meUrl = `${apiBaseUrl}/api/v1/me`;

      const requestMe = async (token: string): Promise<Response> =>
        fetch(meUrl, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });

      try {
        let token = await fbUser.getIdToken(forceTokenRefresh);
        let response = await requestMe(token);

        // Retry once with a force-refreshed Firebase ID token if 401 occurs on cached token
        if (response.status === 401 && !forceTokenRefresh) {
          token = await fbUser.getIdToken(true);
          response = await requestMe(token);
        }

        if (isStale()) {
          return;
        }

        if (!response.ok) {
          const parsedError = await parseErrorEnvelope(response);
          if (isStale()) {
            return;
          }
          setUser(null);
          setMemberships([]);
          setError(parsedError);
          setLoading(false);
          return;
        }

        const json: unknown = await response.json();
        const me = parseMeResponse(json);

        if (isStale()) {
          return;
        }

        setUser(me.user);
        setMemberships(me.memberships);
        setError(null);
        setLoading(false);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        if (isStale()) {
          return;
        }

        // Preserve Firebase session on ordinary network errors; surface error state only
        setError({
          code: 'NETWORK_ERROR',
          message:
            err instanceof Error
              ? err.message
              : 'Network error while loading user profile',
        });
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    let unsubscribe: (() => void) | undefined;

    try {
      const auth = getFirebaseAuth();
      unsubscribe = onAuthStateChanged(
        auth,
        (nextFirebaseUser) => {
          if (!mountedRef.current) {
            return;
          }

          setFirebaseUser(nextFirebaseUser);

          if (!nextFirebaseUser) {
            requestSeqRef.current += 1;
            abortControllerRef.current?.abort();
            setUser(null);
            setMemberships([]);
            setError(null);
            setLoading(false);
            return;
          }

          setUser(null);
          setMemberships([]);
          setError(null);
          setLoading(true);
          void fetchBackendProfile(nextFirebaseUser, false);
        },
        (authErr) => {
          if (!mountedRef.current) {
            return;
          }
          requestSeqRef.current += 1;
          abortControllerRef.current?.abort();
          setUser(null);
          setMemberships([]);
          setError({
            code: 'FIREBASE_AUTH_ERROR',
            message: authErr.message,
          });
          setLoading(false);
        },
      );
    } catch (initErr: unknown) {
      setError({
        code: 'FIREBASE_CONFIG_ERROR',
        message:
          initErr instanceof Error
            ? initErr.message
            : 'Failed to initialize Firebase Auth',
      });
      setLoading(false);
    }

    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      abortControllerRef.current?.abort();
      unsubscribe?.();
    };
  }, [fetchBackendProfile]);

  const refreshProfile = useCallback(async (): Promise<void> => {
    const auth = getFirebaseAuth();
    const current = auth.currentUser ?? firebaseUser;
    if (!current) {
      if (mountedRef.current) {
        setUser(null);
        setMemberships([]);
        setError(null);
        setLoading(false);
      }
      return;
    }

    if (mountedRef.current) {
      setLoading(true);
    }
    await fetchBackendProfile(current, true);
  }, [fetchBackendProfile, firebaseUser]);

  const signOut = useCallback(async (): Promise<void> => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();

    const auth = getFirebaseAuth();
    await firebaseSignOut(auth);

    if (mountedRef.current) {
      setFirebaseUser(null);
      setUser(null);
      setMemberships([]);
      setError(null);
      setLoading(false);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      user,
      memberships,
      loading,
      error,
      refreshProfile,
      signOut,
    }),
    [firebaseUser, user, memberships, loading, error, refreshProfile, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
