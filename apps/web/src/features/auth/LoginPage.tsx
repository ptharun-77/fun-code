import { AccountStatus } from '@fun-code/contracts';
import { Button, Input } from '@fun-code/ui';
import { type SignInInput, signInSchema } from '@fun-code/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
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
import { formatBackendAuthError, formatFirebaseAuthError } from './authErrors';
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

  const hasBackendProfileBlock =
    !loading && firebaseUser !== null && user === null && authError !== null;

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
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => {
                void refreshProfile();
              }}
            >
              Retry profile sync
            </Button>
            <Button
              size="sm"
              variant="ghost"
              leftIcon={<LogOut className="h-3.5 w-3.5" />}
              onClick={() => {
                void signOut();
              }}
            >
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
        <Input
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="you@institution.edu"
          leadingIcon={<Mail className="h-4 w-4" />}
          error={errors.email?.message}
          {...register('email')}
        />

        <div className="space-y-1.5">
          <Input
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
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fc-ink-muted transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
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
              disabled={resetLoading}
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
          isLoading={isSubmitting || (loading && firebaseUser !== null)}
          className="w-full"
        >
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
