import { Badge, Button, Card } from '@fun-code/ui';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
} from 'lucide-react';
import type { ReactElement } from 'react';

export interface PublicCertificateData {
  certificateId: string;
  studentName: string;
  collegeName: string;
  courseName: string;
  issuedAt: string;
  status: 'PENDING' | 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  downloadUrl?: string;
}

export interface PublicVerifyCertificatePageProps {
  certificate: PublicCertificateData;
}

export function PublicVerifyCertificatePage({
  certificate,
}: PublicVerifyCertificatePageProps): ReactElement {
  const isActive = certificate.status === 'ACTIVE';
  const isRevoked = certificate.status === 'REVOKED';
  const isPending = certificate.status === 'PENDING';

  return (
    <main className="flex min-h-screen items-center justify-center bg-fc-canvas p-4 md:p-6">
      <Card className="w-full max-w-lg space-y-5 p-8 text-center">
        {isActive ? (
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-fc-success border border-emerald-200">
            <CheckCircle2 className="h-9 w-9" />
          </div>
        ) : isRevoked ? (
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-50 text-fc-danger border border-red-200">
            <AlertTriangle className="h-9 w-9" />
          </div>
        ) : (
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-amber-50 text-amber-600 border border-amber-200">
            <Clock className="h-9 w-9" />
          </div>
        )}

        <div className="space-y-1">
          <Badge
            variant={
              isActive ? 'success' : isRevoked ? 'danger' : 'warning'
            }
          >
            {certificate.status}
          </Badge>
          <h1 className="text-2xl font-bold text-slate-900">
            {isActive
              ? 'Certificate Verified'
              : isRevoked
                ? 'Certificate Revoked'
                : isPending
                  ? 'Issuance Pending'
                  : 'Certificate Expired'}
          </h1>
          {isPending && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
              This certificate PDF is still being generated and verified. It is
              not yet active.
            </p>
          )}
          {isRevoked && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-fc-danger">
              Warning: This certificate has been revoked by the issuing
              institution and is no longer valid.
            </p>
          )}
        </div>

        <dl className="divide-y divide-fc-border rounded-xl border border-fc-border bg-fc-canvas text-left text-sm">
          <div className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-slate-500">Student Name</dt>
            <dd className="font-semibold text-slate-900">
              {certificate.studentName}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-slate-500">College</dt>
            <dd className="font-semibold text-slate-900">
              {certificate.collegeName}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-slate-500">Course</dt>
            <dd className="font-semibold text-slate-900">
              {certificate.courseName}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-slate-500">Issued Date</dt>
            <dd className="font-mono text-xs text-slate-700">
              {certificate.issuedAt.slice(0, 10)}
            </dd>
          </div>
          <div className="flex justify-between gap-4 px-4 py-2.5">
            <dt className="text-slate-500">Certificate ID</dt>
            <dd className="font-mono text-xs text-slate-700">
              {certificate.certificateId}
            </dd>
          </div>
        </dl>

        {certificate.downloadUrl ? (
          <a href={certificate.downloadUrl} download className="inline-block w-full">
            <Button variant="primary" size="md" className="w-full">
              <Download className="h-4 w-4" />
              Download PDF
            </Button>
          </a>
        ) : (
          <Button variant="primary" size="md" className="w-full" disabled>
            <Download className="h-4 w-4" />
            Download PDF
          </Button>
        )}
      </Card>
    </main>
  );
}
