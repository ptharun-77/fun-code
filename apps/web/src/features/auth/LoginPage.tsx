import { Button, Card } from '@fun-code/ui';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { Code2 } from 'lucide-react';
import { type FormEvent, type ReactElement, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { getFirebaseAuth } from '../../lib/firebase';

export function LoginPage(): ReactElement {
  const { refreshProfile, error: authError } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath =
    (location.state as { from?: { pathname?: string } } | null)?.from
      ?.pathname ?? '/admin/problems';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const auth = getFirebaseAuth();
      await signInWithEmailAndPassword(auth, email.trim(), password);
      await refreshProfile();
      navigate(fromPath, { replace: true });
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to sign in',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-fc-canvas flex items-center justify-center p-6">
      <Card className="w-full max-w-md space-y-6">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-fc-primary-soft text-fc-primary">
            <Code2 className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900">
              Sign in to FUN CODE
            </h1>
            <p className="text-xs text-slate-500">
              Use your Firebase account credentials to continue.
            </p>
          </div>
        </div>

        {(errorMessage ?? authError?.message) && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
          >
            {errorMessage ?? authError?.message}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => { setEmail(e.target.value); }}
              placeholder="admin@funcode.dev"
              className="mt-1 w-full rounded-xl border border-fc-border bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => { setPassword(e.target.value); }}
              placeholder="••••••••"
              className="mt-1 w-full rounded-xl border border-fc-border bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            className="w-full"
            disabled={submitting}
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </Button>
        </form>
      </Card>
    </main>
  );
}

export default LoginPage;
