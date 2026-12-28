import { Button, Card, Skeleton } from '@fun-code/ui';
import { AlertCircle } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getWebEnv } from '../../lib/env';
import {
  type PublicCertificateData,
  PublicVerifyCertificatePage,
} from './PublicVerifyCertificatePage';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'loaded'; certificate: PublicCertificateData }
  | { kind: 'error'; message: string };

export function PublicVerifyCertificateRoute(): ReactElement {
  const { certificateId } = useParams<{ certificateId: string }>();
  const trimmedId = certificateId?.trim() ?? '';
  const [state, setState] = useState<LoadState>(() =>
    trimmedId
      ? { kind: 'loading' }
      : { kind: 'error', message: 'Missing certificate identifier.' },
  );

  useEffect(() => {
    if (!trimmedId) {
      setState({ kind: 'error', message: 'Missing certificate identifier.' });
      return;
    }

    const controller = new AbortController();
    setState({ kind: 'loading' });

    const { apiBaseUrl } = getWebEnv();
    const base = apiBaseUrl.endsWith('/') ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
    const url = `${base}/api/v1/certificates/verify/${encodeURIComponent(trimmedId)}`;

    void fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            message?: string;
          } | null;
          throw new Error(
            payload?.message ??
              (response.status === 404
                ? `Certificate "${trimmedId}" was not found.`
                : `Unable to verify certificate (HTTP ${response.status}).`),
          );
        }
        return (await response.json()) as PublicCertificateData;
      })
      .then((certificate) => {
        const resolvedDownloadUrl =
          certificate.downloadUrl &&
          certificate.downloadUrl.startsWith('/api/') &&
          base.length > 0
            ? `${base}${certificate.downloadUrl}`
            : certificate.downloadUrl;

        setState({
          kind: 'loaded',
          certificate: {
            ...certificate,
            downloadUrl: resolvedDownloadUrl,
          },
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setState({
          kind: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to load certificate verification details.',
        });
      });

    return () => {
      controller.abort();
    };
  }, [trimmedId]);

  if (state.kind === 'loading') {
    return (
      <main
        className="flex min-h-screen items-center justify-center bg-fc-canvas p-4 md:p-6"
        aria-label="Verifying certificate"
      >
        <Card className="w-full max-w-lg space-y-4 p-8">
          <Skeleton className="mx-auto h-16 w-16 rounded-full" />
          <Skeleton className="mx-auto h-6 w-48 rounded-lg" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </Card>
      </main>
    );
  }

  if (state.kind === 'error') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-fc-canvas p-4 md:p-6">
        <Card role="alert" className="w-full max-w-md space-y-4 p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-50 text-fc-danger border border-red-200">
            <AlertCircle className="h-7 w-7" />
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-900">
              Certificate Unavailable
            </h1>
            <p className="text-sm text-slate-600">{state.message}</p>
          </div>
          <Link to="/" className="inline-block">
            <Button variant="secondary" size="sm">
              Return Home
            </Button>
          </Link>
        </Card>
      </main>
    );
  }

  return <PublicVerifyCertificatePage certificate={state.certificate} />;
}

export default PublicVerifyCertificateRoute;
