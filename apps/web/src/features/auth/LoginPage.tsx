import { AccountStatus } from '@fun-code/contracts';
import { Button } from '@fun-code/ui';
import { type SignInInput, signInSchema } from '@fun-code/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
} from 'firebase/auth';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { getFirebaseAuth } from '../../lib/firebase';
import {
  formatAccountStatusError,
  formatBackendAuthError,
  formatFirebaseAuthError,
} from './authErrors';
import { AuthField } from './AuthField';
import { AuthLayout } from './AuthLayout';

interface LocationState {
  from?: {
    pathname?: string;
    search?: string;
  };
}

export function LoginPage(): ReactElement {
  const { firebaseUser, user, loading, error: authError, refreshProfile, signOut } =
    useAuth();
  const { success: toastSuccess, error: toastError } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [showPassword, setShowPassword] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<SignInInput>({
    resolver: zodResolver(signInSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const isVerifiedActiveUser =
    !loading &&
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE;

  useEffect(() => {
    if (!isVerifiedActiveUser) {
      return;
    }

    const state = location.state as LocationState | null;
    const target = state?.from?.pathname
      ? `${state.from.pathname}${state.from.search ?? ''}`
      : '/dashboard';

    navigate(target, { replace: true });
  }, [isVerifiedActiveUser, location.state, navigate]);

  const onSubmit = async (values: SignInInput): Promise<void> => {
    setSubmitError(null);
    setResetSent(false);
    try {
      const auth = getFirebaseAuth();
      await signInWithEmailAndPassword(auth, values.email, values.password);
    } catch (err: unknown) {
      setSubmitError(formatFirebaseAuthError(err));
    }
  };

  const handlePasswordReset = async (): Promise<void> => {
    const email = getValues('email').trim();
    if (!email) {
      setSubmitError('Enter your email address first to receive a password reset link.');
      return;
    }

    setSubmitError(null);
    setResetLoading(true);
    try {
      const auth = getFirebaseAuth();
      await sendPasswordResetEmail(auth, email);
      setResetSent(true);
      toastSuccess('Reset email sent', `Check ${email} for reset instructions.`);
    } catch (err: unknown) {
      const message = formatFirebaseAuthError(err);
      setSubmitError(message);
      toastError('Reset failed', message);
    } finally {
      setResetLoading(false);
    }
  };

  const handleGoogleSignIn = async (): Promise<void> => {
    setSubmitError(null);
    setResetSent(false);
    setGoogleLoading(true);
    try {
      const auth = getFirebaseAuth();
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (err: unknown) {
      setSubmitError(formatFirebaseAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  };

  const hasBackendProfileBlock =
    !loading && firebaseUser !== null && user === null && authError !== null;
  const inactiveAccountNotice =
    !loading &&
    firebaseUser !== null &&
    user !== null &&
    user.status !== AccountStatus.ACTIVE
      ? formatAccountStatusError(user.status)
      : null;

  return (
    <AuthLayout
      variant="login"
      title="Sign in to FUN CODE"
      subtitle="Access your coding workspace, assignments, and live contests."
      footer={
        <p>
          New to FUN CODE?{' '}
          <Link
            to="/signup"
            className="rounded font-semibold text-fuchsia-300 transition-colors hover:text-fuchsia-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            Create an account
          </Link>
        </p>
      }
    >
      {hasBackendProfileBlock ? (
        <div
          role="alert"
          className="mb-5 space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="space-y-1">
              <p className="font-semibold">Workspace profile verification pending</p>
              <p>{formatBackendAuthError(authError)}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void refreshProfile();
              }}
            >
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
              Retry profile sync
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void signOut();
              }}
            >
              <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        </div>
      ) : null}

      {inactiveAccountNotice ? (
        <div
          role="alert"
          className="mb-5 space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-fc-danger" />
            <div className="space-y-1">
              <p className="font-semibold">{inactiveAccountNotice.title}</p>
              <p>{inactiveAccountNotice.message}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void refreshProfile();
              }}
            >
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
              Retry profile sync
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void signOut();
              }}
            >
              <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        </div>
      ) : null}

      {submitError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-fc-danger"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{submitError}</span>
        </div>
      ) : null}

      {resetSent ? (
        <div
          role="status"
          className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-medium text-emerald-800"
        >
          Password reset instructions have been sent if an account exists for that email.
        </div>
      ) : null}

      <form
        noValidate
        onSubmit={(event) => {
          void handleSubmit(onSubmit)(event);
        }}
        className="space-y-4"
      >
        <AuthField
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="you@institution.edu"
          leadingIcon={<Mail className="h-4 w-4" />}
          error={errors.email?.message}
          {...register('email')}
        />

        <div className="space-y-1.5">
          <AuthField
            label="Password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder="Enter your password"
            leadingIcon={<Lock className="h-4 w-4" />}
            error={errors.password?.message}
            trailingSlot={
              <button
                type="button"
                onClick={() => {
                  setShowPassword((prev) => !prev);
                }}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
              >
                {showPassword ? (
                  <EyeOff aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <Eye aria-hidden="true" className="h-4 w-4" />
                )}
              </button>
            }
            {...register('password')}
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={
                resetLoading ||
                isSubmitting ||
                googleLoading ||
                (loading && firebaseUser !== null)
              }
              onClick={() => {
                void handlePasswordReset();
              }}
              className="text-xs font-medium text-fc-primary transition-colors hover:text-fc-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 rounded disabled:opacity-50"
            >
              {resetLoading ? 'Sending reset link...' : 'Forgot password?'}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          size="lg"
          disabled={googleLoading || isSubmitting || (loading && firebaseUser !== null)}
          aria-busy={isSubmitting || (loading && firebaseUser !== null) ? 'true' : undefined}
          className="w-full"
        >
          {isSubmitting || (loading && firebaseUser !== null) ? 'Signing in...' : 'Sign in'}
        </Button>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-fc-border" />
          <span className="mx-3 shrink-0 text-xs font-medium text-slate-500">
            or continue with
          </span>
          <div className="flex-grow border-t border-fc-border" />
        </div>

        <Button
          type="button"
          variant="secondary"
          size="lg"
          disabled={googleLoading || isSubmitting || (loading && firebaseUser !== null)}
          aria-busy={googleLoading ? 'true' : undefined}
          onClick={() => {
            void handleGoogleSignIn();
          }}
          className="w-full"
        >
          <svg
            aria-hidden="true"
            className="h-4 w-4"
            viewBox="0 0 24 24"
          >
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          <span>{googleLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
        </Button>
      </form>
    </AuthLayout>
  );
}
