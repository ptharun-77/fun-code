import { Badge, Button } from '@fun-code/ui';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  LogOut,
  MailWarning,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { type ReactElement, useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { AuthLayout } from './AuthLayout';
import {
  type AcceptInvitationByTokenResult,
  type InvitationPreviewResult,
  type InvitationService,
  unconfiguredInvitationService,
} from './invitationService';

export interface AcceptInvitePageProps {
  invitationService?: InvitationService;
}

type InviteFlowState =
  | { phase: 'loading' }
  | { phase: 'preview'; result: InvitationPreviewResult }
  | { phase: 'accepted'; activatedAt: string; tenantName: string };

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `invite-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatExpiry(iso?: string): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function AcceptInvitePage({
  invitationService = unconfiguredInvitationService,
}: AcceptInvitePageProps): ReactElement {
  const { token: rawToken } = useParams<{ token: string }>();
  const token = rawToken?.trim() ?? '';

  const location = useLocation();
  const navigate = useNavigate();
  const { firebaseUser, loading: authLoading, refreshProfile, signOut } =
    useAuth();

  const [flowState, setFlowState] = useState<InviteFlowState>(() =>
    token
      ? { phase: 'loading' }
      : {
          phase: 'preview',
          result: {
            status: 'invalid',
            message: 'This invitation link is missing a valid invitation token.',
          },
        },
  );
  const [accepting, setAccepting] = useState(false);
  const [acceptOutcome, setAcceptOutcome] = useState<
    Exclude<AcceptInvitationByTokenResult, { status: 'accepted' }> | null
  >(null);

  const loadPreview = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (!token) {
        setFlowState({
          phase: 'preview',
          result: {
            status: 'invalid',
            message: 'This invitation link is missing a valid invitation token.',
          },
        });
        return;
      }

      setFlowState({ phase: 'loading' });
      setAcceptOutcome(null);
      try {
        const result = await invitationService.previewInvitation(token, signal);
        if (signal?.aborted) {
          return;
        }
        setFlowState({ phase: 'preview', result });
      } catch (err: unknown) {
        if (signal?.aborted) {
          return;
        }
        setFlowState({
          phase: 'preview',
          result: {
            status: 'error',
            message:
              err instanceof Error && err.message.trim().length > 0
                ? err.message
                : 'Unable to load invitation details. Please try again.',
          },
        });
      }
    },
    [invitationService, token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPreview(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadPreview]);

  const handleAccept = async (): Promise<void> => {
    if (!token || !firebaseUser || accepting) {
      return;
    }

    setAccepting(true);
    setAcceptOutcome(null);
    try {
      const idToken = await firebaseUser.getIdToken();
      const result = await invitationService.acceptInvitation({
        token,
        idToken,
        idempotencyKey: createIdempotencyKey(),
      });

      if (result.status === 'accepted') {
        await refreshProfile();
        const tenantName =
          flowState.phase === 'preview' && flowState.result.status === 'valid'
            ? flowState.result.invitation.tenantName
            : 'your workspace';
        setFlowState({
          phase: 'accepted',
          activatedAt: result.activatedAt,
          tenantName,
        });
        return;
      }

      setAcceptOutcome(result);
    } catch (err: unknown) {
      setAcceptOutcome({
        status: 'error',
        message:
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : 'Unable to accept this invitation right now. Please try again.',
      });
    } finally {
      setAccepting(false);
    }
  };

  const returnLocationState = {
    from: {
      pathname: location.pathname,
      search: location.search,
    },
  };

  return (
    <AuthLayout
      variant="invite"
      title="Accept workspace invitation"
      subtitle="Join your institution cohort on FUN CODE."
      footer={
        <p>
          Need a different account?{' '}
          <Link
            to="/login"
            state={returnLocationState}
            className="rounded font-semibold text-fuchsia-300 transition-colors hover:text-fuchsia-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            Return to sign in
          </Link>
        </p>
      }
    >
      {flowState.phase === 'loading' ? (
        <div
          role="status"
          aria-live="polite"
          className="space-y-3 py-4 text-center text-sm text-slate-600"
        >
          <RefreshCw
            aria-hidden="true"
            className="mx-auto h-6 w-6 animate-spin text-fc-primary motion-reduce:animate-none"
          />
          <p className="font-medium text-slate-800">Checking invitation details...</p>
          <p className="text-xs text-slate-500">
            Verifying your invitation status securely.
          </p>
        </div>
      ) : null}

      {flowState.phase === 'accepted' ? (
        <div className="space-y-4">
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900"
          >
            <CheckCircle2
              aria-hidden="true"
              className="mt-0.5 h-5 w-5 shrink-0 text-fc-success"
            />
            <div className="space-y-1">
              <p className="font-semibold">Invitation accepted</p>
              <p>
                Your membership for <span className="font-semibold">{flowState.tenantName}</span>{' '}
                is now active.
              </p>
            </div>
          </div>

          <Button
            type="button"
            size="lg"
            className="w-full"
            onClick={() => {
              navigate('/dashboard', { replace: true });
            }}
          >
            Continue to dashboard
          </Button>
        </div>
      ) : null}

      {flowState.phase === 'preview' && flowState.result.status === 'invalid' ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900"
          >
            <ShieldAlert
              aria-hidden="true"
              className="mt-0.5 h-5 w-5 shrink-0 text-fc-danger"
            />
            <div className="space-y-1">
              <p className="font-semibold">Invalid invitation</p>
              <p>{flowState.result.message}</p>
            </div>
          </div>
          <Link to="/login" className="block">
            <Button variant="secondary" className="w-full">
              Go to sign in
            </Button>
          </Link>
        </div>
      ) : null}

      {flowState.phase === 'preview' && flowState.result.status === 'expired' ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
          >
            <Clock
              aria-hidden="true"
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
            />
            <div className="space-y-1">
              <p className="font-semibold">Invitation expired</p>
              <p>{flowState.result.message}</p>
            </div>
          </div>
          <Link to="/login" className="block">
            <Button variant="secondary" className="w-full">
              Go to sign in
            </Button>
          </Link>
        </div>
      ) : null}

      {flowState.phase === 'preview' &&
      flowState.result.status === 'already_accepted' ? (
        <div className="space-y-4">
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-xs text-sky-900"
          >
            <UserCheck
              aria-hidden="true"
              className="mt-0.5 h-5 w-5 shrink-0 text-sky-600"
            />
            <div className="space-y-1">
              <p className="font-semibold">Invitation already accepted</p>
              <p>{flowState.result.message}</p>
            </div>
          </div>
          <Link to="/login" className="block">
            <Button className="w-full">Sign in to your workspace</Button>
          </Link>
        </div>
      ) : null}

      {flowState.phase === 'preview' &&
      (flowState.result.status === 'integration_unavailable' ||
        flowState.result.status === 'error') ? (
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
          >
            <AlertCircle
              aria-hidden="true"
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
            />
            <div className="space-y-1">
              <p className="font-semibold">
                {flowState.result.status === 'integration_unavailable'
                  ? 'Invitation service unavailable'
                  : 'Unable to load invitation'}
              </p>
              <p>{flowState.result.message}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                void loadPreview();
              }}
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Retry
            </Button>
            <Link to="/login" state={returnLocationState} className="flex-1">
              <Button variant="ghost" className="w-full">
                Sign in
              </Button>
            </Link>
          </div>
        </div>
      ) : null}

      {flowState.phase === 'preview' && flowState.result.status === 'valid' ? (
        <ValidInvitationPanel
          invitation={flowState.result.invitation}
          firebaseUser={firebaseUser}
          authLoading={authLoading}
          accepting={accepting}
          acceptOutcome={acceptOutcome}
          returnLocationState={returnLocationState}
          onAccept={() => {
            void handleAccept();
          }}
          onSignOut={() => {
            void signOut();
          }}
        />
      ) : null}
    </AuthLayout>
  );
}

interface ValidInvitationPanelProps {
  invitation: Extract<InvitationPreviewResult, { status: 'valid' }>['invitation'];
  firebaseUser: ReturnType<typeof useAuth>['firebaseUser'];
  authLoading: boolean;
  accepting: boolean;
  acceptOutcome: Exclude<AcceptInvitationByTokenResult, { status: 'accepted' }> | null;
  returnLocationState: { from: { pathname: string; search: string } };
  onAccept: () => void;
  onSignOut: () => void;
}

function ValidInvitationPanel({
  invitation,
  firebaseUser,
  authLoading,
  accepting,
  acceptOutcome,
  returnLocationState,
  onAccept,
  onSignOut,
}: ValidInvitationPanelProps): ReactElement {
  const invitedEmail = invitation.invitedEmail?.trim();
  const signedInEmail = firebaseUser?.email?.trim() ?? '';
  const hasEmailMismatch =
    Boolean(invitedEmail && signedInEmail) &&
    invitedEmail?.toLowerCase() !== signedInEmail.toLowerCase();

  const expiryLabel = formatExpiry(invitation.expiresAt);
  const isUnverifiedEmail =
    firebaseUser !== null && !firebaseUser.emailVerified;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-fc-border bg-fc-canvas p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-slate-900">
            {invitation.tenantName}
          </p>
          <Badge variant="indigo">{invitation.role}</Badge>
        </div>
        {invitedEmail ? (
          <p className="text-xs text-slate-600">
            Invited email: <span className="font-medium text-slate-800">{invitedEmail}</span>
          </p>
        ) : null}
        {expiryLabel ? (
          <p className="text-xs text-slate-500">Expires {expiryLabel}</p>
        ) : null}
      </div>

      {acceptOutcome ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900"
        >
          <AlertCircle
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0 text-fc-danger"
          />
          <div className="space-y-1">
            <p className="font-semibold">
              {acceptOutcome.status === 'wrong_email'
                ? 'Signed-in email does not match invitation'
                : acceptOutcome.status === 'expired'
                  ? 'Invitation expired'
                  : acceptOutcome.status === 'already_accepted'
                    ? 'Invitation already accepted'
                    : acceptOutcome.status === 'integration_unavailable'
                      ? 'Invitation service unavailable'
                      : 'Unable to accept invitation'}
            </p>
            <p>{acceptOutcome.message}</p>
          </div>
        </div>
      ) : null}

      {!firebaseUser ? (
        <div className="space-y-3">
          <p className="text-xs text-slate-600">
            Sign in or create an account with your invited email to accept this
            invitation.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Link to="/login" state={returnLocationState} className="flex-1">
              <Button size="lg" className="w-full">
                Sign in to accept
              </Button>
            </Link>
            <Link to="/signup" state={returnLocationState} className="flex-1">
              <Button variant="secondary" size="lg" className="w-full">
                Create account
              </Button>
            </Link>
          </div>
        </div>
      ) : hasEmailMismatch ? (
        <div className="space-y-3">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
          >
            <MailWarning
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
            />
            <div className="space-y-1">
              <p className="font-semibold">Wrong account signed in</p>
              <p>
                You are signed in as <span className="font-semibold">{signedInEmail}</span>,
                but this invitation was issued for{' '}
                <span className="font-semibold">{invitedEmail}</span>.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            onClick={onSignOut}
          >
            <LogOut aria-hidden="true" className="h-4 w-4" />
            Sign out &amp; switch account
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {isUnverifiedEmail ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
            >
              <MailWarning
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
              />
              <span>
                Your email address ({signedInEmail || 'current account'}) is not
                verified yet. Backend policy may require email verification
                before activation.
              </span>
            </div>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              size="lg"
              disabled={accepting || authLoading}
              aria-busy={accepting ? 'true' : undefined}
              className="flex-1"
              onClick={onAccept}
            >
              {accepting ? 'Activating membership...' : 'Accept invitation'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="lg"
              disabled={accepting}
              onClick={onSignOut}
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
