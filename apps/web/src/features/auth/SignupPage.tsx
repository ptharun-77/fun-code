import { AccountStatus } from '@fun-code/contracts';
import { Button } from '@fun-code/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  createUserWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  User as UserIcon,
} from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { useAuth } from '../../contexts/AuthContext';
import { getFirebaseAuth } from '../../lib/firebase';
import {
  formatAccountStatusError,
  formatBackendAuthError,
  formatFirebaseAuthError,
} from './authErrors';
import { AuthField } from './AuthField';
import { AuthLayout } from './AuthLayout';

const signUpSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(120, 'Full name must be 120 characters or fewer'),
    email: z.string().trim().email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

type SignUpInput = z.infer<typeof signUpSchema>;

export function SignupPage(): ReactElement {
  const { firebaseUser, user, loading, error: authError, refreshProfile, signOut } =
    useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [showPassword, setShowPassword] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignUpInput>({
    resolver: zodResolver(signUpSchema),
    defaultValues: {
      displayName: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  });

  const locationState = location.state as {
    from?: { pathname?: string; search?: string };
  } | null;

  // Only redirect when backend /api/v1/me confirms an ACTIVE user profile.
  const isVerifiedActiveUser =
    !loading &&
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE;

  useEffect(() => {
    if (!isVerifiedActiveUser) {
      return;
    }
    const target = locationState?.from?.pathname
      ? `${locationState.from.pathname}${locationState.from.search ?? ''}`
      : '/dashboard';
    navigate(target, { replace: true });
  }, [isVerifiedActiveUser, locationState, navigate]);

  const onSubmit = async (values: SignUpInput): Promise<void> => {
    setSubmitError(null);
    try {
      const auth = getFirebaseAuth();
      const credential = await createUserWithEmailAndPassword(
        auth,
        values.email,
        values.password,
      );
      await updateProfile(credential.user, {
        displayName: values.displayName,
      });
    } catch (err: unknown) {
      setSubmitError(formatFirebaseAuthError(err));
    }
  };

  if (!loading && firebaseUser !== null && user !== null && user.status !== AccountStatus.ACTIVE) {
    const statusNotice = formatAccountStatusError(user.status);
    return (
      <AuthLayout
        variant="provisioning"
        title={statusNotice.title}
        subtitle="Your account cannot enter the workspace right now."
        footer={
          <p>
            Need help?{' '}
            <Link
              to="/login"
              state={locationState}
              className="rounded font-semibold text-fuchsia-300 transition-colors hover:text-fuchsia-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              Return to sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900"
          >
            <AlertCircle
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-fc-danger"
            />
            <span>{statusNotice.message}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                void refreshProfile();
              }}
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Retry profile sync
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void signOut();
              }}
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  // Firebase account created/signed in, but backend profile not yet provisioned
  if (!loading && firebaseUser !== null && user === null) {
    return (
      <AuthLayout
        variant="provisioning"
        title="Account provisioning pending"
        subtitle="Your Firebase account is authenticated and awaiting FUN CODE workspace activation."
        footer={
          <p>
            Already provisioned?{' '}
            <Link
              to="/login"
              className="rounded font-semibold text-fuchsia-300 transition-colors hover:text-fuchsia-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              Return to sign in
            </Link>
          </p>
        }
      >
        <div className="space-y-4">
          <ol aria-label="Account activation steps" className="space-y-2.5">
            <li className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
              <CheckCircle2
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-fc-success"
              />
              <div className="min-w-0 space-y-0.5 text-xs">
                <p className="font-semibold text-slate-900">
                  1. Firebase identity verified
                </p>
                <p className="truncate text-slate-600">
                  Signed in as {firebaseUser.email ?? 'your account'}
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3 rounded-xl border border-fc-border bg-fc-canvas p-3.5">
              <RefreshCw
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-fc-primary"
              />
              <div className="min-w-0 space-y-0.5 text-xs">
                <p className="font-semibold text-slate-900">
                  2. Campus workspace profile sync
                </p>
                <p className="text-slate-600">
                  Awaiting active FUN CODE profile provisioning from your institution.
                </p>
              </div>
            </li>
          </ol>

          {authError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
            >
              <AlertCircle
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
              />
              <span>{formatBackendAuthError(authError)}</span>
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <Button
              variant="primary"
              className="flex-1"
              onClick={() => {
                void refreshProfile();
              }}
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Check provisioning status
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                void signOut();
              }}
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      variant="signup"
      title="Create your FUN CODE account"
      subtitle="Register with your academic or personal email to get started."
      footer={
        <p>
          Already have an account?{' '}
          <Link
            to="/login"
            className="rounded font-semibold text-fuchsia-300 transition-colors hover:text-fuchsia-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            Sign in
          </Link>
        </p>
      }
    >
      {submitError ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-fc-danger"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{submitError}</span>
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
          label="Full name"
          type="text"
          autoComplete="name"
          placeholder="Vandana Sharma"
          leadingIcon={<UserIcon className="h-4 w-4" />}
          error={errors.displayName?.message}
          {...register('displayName')}
        />

        <AuthField
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="you@institution.edu"
          leadingIcon={<Mail className="h-4 w-4" />}
          error={errors.email?.message}
          {...register('email')}
        />

        <AuthField
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          hint="Minimum 8 characters"
          placeholder="Create a strong password"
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

        <AuthField
          label="Confirm password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder="Re-enter your password"
          leadingIcon={<Lock className="h-4 w-4" />}
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />

        <Button
          type="submit"
          size="lg"
          disabled={isSubmitting || (loading && firebaseUser !== null)}
          aria-busy={isSubmitting || (loading && firebaseUser !== null) ? 'true' : undefined}
          className="w-full"
        >
          {isSubmitting || (loading && firebaseUser !== null)
            ? 'Creating account...'
            : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  );
}
