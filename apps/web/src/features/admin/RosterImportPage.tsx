import {
  type CsvPreviewRowIssue,
  Role,
  type StudentCsvPreviewReport,
} from '@fun-code/contracts';
import { Badge, Button, Card } from '@fun-code/ui';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import {
  type ChangeEvent,
  type DragEvent,
  type ReactElement,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppShell, TenantScopeSelect } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  getActiveMemberships,
  isGlobalAdminRole,
  resolveActiveTenantId,
  resolveActiveTenantIdForRoles,
} from '../../lib/apiClient';
import {
  commitRosterCsv,
  fetchImportJobStatus,
  listTenants,
  previewRosterCsv,
  type StudentImportCommitResult,
} from './adminApi';

type PreviewTab = 'valid' | 'duplicate' | 'error';

const MAX_CSV_BYTES = 5 * 1024 * 1024;
const ROSTER_IMPORT_ROLES = [
  Role.COLLEGE_ADMIN,
  Role.COLLEGE_COORDINATOR,
] as const;

interface PreviewLockSnapshot {
  tenantId: string;
  file: File;
  fileSignature: string;
  defaultBatchId: string;
  defaultSectionId: string;
  sendInvitationEmails: boolean;
  idempotencyKey: string;
}

function getFileSignature(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

async function computeContentIdempotencyKey(params: {
  tenantId: string;
  file: File;
  defaultBatchId: string;
  defaultSectionId: string;
  sendInvitationEmails: boolean;
}): Promise<string> {
  const bytes = await params.file.arrayBuffer();
  const optionsBytes = new TextEncoder().encode(
    JSON.stringify({
      tenantId: params.tenantId,
      defaultBatchId: params.defaultBatchId,
      defaultSectionId: params.defaultSectionId,
      sendInvitationEmails: params.sendInvitationEmails,
    }),
  );
  const combined = new Uint8Array(bytes.byteLength + optionsBytes.byteLength);
  combined.set(new Uint8Array(bytes), 0);
  combined.set(optionsBytes, bytes.byteLength);

  const subtle = (globalThis.crypto as { subtle?: SubtleCrypto } | undefined)
    ?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', combined);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `roster-${hex.slice(0, 32)}`;
  }

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (const byte of combined) {
    h1 ^= byte;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= byte + ((h1 >>> 16) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `roster-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function RosterImportPage(): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const { toast } = useToast();
  const globalAdmin = isGlobalAdminRole(user);

  const activeAdminMemberships = useMemo(
    () =>
      getActiveMemberships(user, memberships).filter((m) =>
        (ROSTER_IMPORT_ROLES as readonly Role[]).includes(m.role),
      ),
    [memberships, user],
  );

  const defaultTenantId = globalAdmin
    ? resolveActiveTenantId(user, memberships)
    : resolveActiveTenantIdForRoles(user, memberships, ROSTER_IMPORT_ROLES);

  const tenantsQuery = useQuery({
    queryKey: ['roster-import-tenants'],
    queryFn: () => listTenants({ limit: 50 }, firebaseUser),
    enabled: globalAdmin && Boolean(firebaseUser),
    retry: false,
  });

  const [selectedTenantId, setSelectedTenantId] = useState<string>(
    defaultTenantId ?? '',
  );

  const availableTenants = useMemo(() => {
    if (globalAdmin) {
      return (tenantsQuery.data?.items ?? []).map((t) => ({
        id: t.id,
        name: t.name,
      }));
    }
    return activeAdminMemberships.map((m) => ({
      id: m.tenantId,
      name: m.tenantId,
    }));
  }, [activeAdminMemberships, globalAdmin, tenantsQuery.data]);

  const tenantId = useMemo(() => {
    const candidate = selectedTenantId.trim() || defaultTenantId || '';
    if (!candidate) {
      return '';
    }
    if (globalAdmin) {
      return candidate;
    }
    return activeAdminMemberships.some((m) => m.tenantId === candidate)
      ? candidate
      : '';
  }, [activeAdminMemberships, defaultTenantId, globalAdmin, selectedTenantId]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [defaultBatchId, setDefaultBatchId] = useState('');
  const [defaultSectionId, setDefaultSectionId] = useState('');
  const [sendInvitationEmails, setSendInvitationEmails] = useState(true);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [commitLoading, setCommitLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<StudentCsvPreviewReport | null>(null);
  const [previewLock, setPreviewLock] = useState<PreviewLockSnapshot | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<PreviewTab>('valid');
  const [commitResult, setCommitResult] =
    useState<StudentImportCommitResult | null>(null);
  const [jobStatus, setJobStatus] = useState<Record<string, unknown> | null>(
    null,
  );

  const normalizedBatchId = defaultBatchId.trim();
  const normalizedSectionId = defaultSectionId.trim();

  const isPreviewStale = Boolean(
    preview &&
      previewLock &&
      (previewLock.tenantId !== tenantId ||
        !selectedFile ||
        previewLock.fileSignature !== getFileSignature(selectedFile) ||
        previewLock.defaultBatchId !== normalizedBatchId ||
        previewLock.defaultSectionId !== normalizedSectionId ||
        previewLock.sendInvitationEmails !== sendInvitationEmails),
  );

  const runPreview = async (file: File): Promise<void> => {
    setErrorMessage(null);
    setCommitResult(null);
    setJobStatus(null);

    if (!tenantId) {
      setErrorMessage(
        'An active college tenant is required before previewing a roster CSV.',
      );
      return;
    }

    if (!file.name.toLowerCase().endsWith('.csv')) {
      setErrorMessage('Only .csv files are permitted for roster imports.');
      return;
    }
    if (file.size === 0) {
      setErrorMessage('CSV file cannot be empty.');
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setErrorMessage('CSV file exceeds the 5 MB limit.');
      return;
    }

    setSelectedFile(file);
    setPreviewLoading(true);

    try {
      const optionsAtPreview = {
        defaultBatchId: normalizedBatchId,
        defaultSectionId: normalizedSectionId,
        sendInvitationEmails,
      };

      const [report, computedKey] = await Promise.all([
        previewRosterCsv(tenantId, file, optionsAtPreview, firebaseUser),
        computeContentIdempotencyKey({
          tenantId,
          file,
          ...optionsAtPreview,
        }),
      ]);

      setPreview(report);
      setPreviewLock({
        tenantId,
        file,
        fileSignature: getFileSignature(file),
        ...optionsAtPreview,
        idempotencyKey: computedKey,
      });

      if (report.validCount > 0) {
        setActiveTab('valid');
      } else if (
        report.duplicateEmailCount + report.duplicateRegisterNoCount >
        0
      ) {
        setActiveTab('duplicate');
      } else {
        setActiveTab('error');
      }
    } catch (err: unknown) {
      setPreview(null);
      setPreviewLock(null);
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to preview CSV file.',
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file) {
      void runPreview(file);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setDragging(false);
    if (!tenantId) {
      setErrorMessage(
        'Select or activate a valid college tenant before uploading a CSV file.',
      );
      return;
    }
    const file = e.dataTransfer.files[0];
    if (file) {
      void runPreview(file);
    }
  };

  const handleCommit = async (): Promise<void> => {
    if (!preview || !previewLock || isPreviewStale) {
      setErrorMessage(
        'Re-run preview with your current file, tenant, and options before committing.',
      );
      return;
    }
    setCommitLoading(true);
    setErrorMessage(null);
    try {
      const committed = await commitRosterCsv(
        previewLock.tenantId,
        previewLock.file,
        {
          defaultBatchId: previewLock.defaultBatchId,
          defaultSectionId: previewLock.defaultSectionId,
          sendInvitationEmails: previewLock.sendInvitationEmails,
        },
        previewLock.idempotencyKey,
        firebaseUser,
      );
      setCommitResult(committed);
      toast({
        variant: 'success',
        title: 'Import Queued',
        description: `Job ${committed.importId} queued for ${committed.totalRows} rows.`,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to commit CSV import.';
      setErrorMessage(msg);
      toast({
        variant: 'error',
        title: 'Commit Failed',
        description: msg,
      });
    } finally {
      setCommitLoading(false);
    }
  };

  const handleCheckStatus = async (): Promise<void> => {
    if (!commitResult || !tenantId) {
      return;
    }
    try {
      const status = await fetchImportJobStatus(
        commitResult.tenantId || tenantId,
        commitResult.importId,
        firebaseUser,
      );
      setJobStatus(status);
    } catch (err: unknown) {
      toast({
        variant: 'error',
        title: 'Status Refresh Failed',
        description:
          err instanceof Error ? err.message : 'Unable to check import job.',
      });
    }
  };

  const duplicateIssues: CsvPreviewRowIssue[] = preview
    ? [...preview.duplicateEmails, ...preview.duplicateRegisterNos]
    : [];
  const totalDuplicates = preview
    ? preview.duplicateEmailCount + preview.duplicateRegisterNoCount
    : 0;

  return (
    <AppShell
      tenantId={tenantId || null}
      topNavTitle="Bulk Student Roster Import"
      topNavSubtitle="Upload CSV (max 5 MB), inspect dry-run validation rows, and commit idempotently"
      topNavActions={
        <TenantScopeSelect
          activeTenantId={tenantId}
          options={availableTenants}
          onChange={(next) => {
            setSelectedTenantId(next);
            setPreview(null);
            setPreviewLock(null);
            setCommitResult(null);
            setJobStatus(null);
          }}
        />
      }
    >
      {!tenantId && (
        <Card role="alert" className="border-red-200 bg-red-50/80">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-fc-danger shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-red-900">
                  {globalAdmin
                    ? 'Select a target college tenant'
                    : 'Active tenant membership required'}
                </p>
                <p className="text-xs text-red-800">
                  {globalAdmin
                    ? 'Choose an active college tenant above before uploading or committing a student roster CSV.'
                    : 'Your account does not hold an active College Admin or Coordinator membership for bulk roster imports.'}
                </p>
              </div>
            </div>
            {globalAdmin && availableTenants.length > 0 && (
              <select
                aria-label="Choose target tenant for import"
                value={tenantId}
                onChange={(e) => {
                  setSelectedTenantId(e.target.value);
                  setPreview(null);
                  setPreviewLock(null);
                }}
                className="rounded-xl border border-fc-border bg-white px-3 py-2 text-xs font-semibold text-slate-900"
              >
                <option value="">Select tenant...</option>
                {availableTenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900">
              1. Upload CSV File
            </h2>
            <Badge variant="indigo">.csv · max 5 MB</Badge>
          </div>

          <div
            role="button"
            tabIndex={tenantId ? 0 : -1}
            aria-disabled={!tenantId}
            aria-label="Drop CSV file here or browse"
            onDragOver={(e) => {
              e.preventDefault();
              if (tenantId) {
                setDragging(true);
              }
            }}
            onDragLeave={() => {
              setDragging(false);
            }}
            onDrop={handleDrop}
            onClick={() => {
              if (tenantId) {
                inputRef.current?.click();
              }
            }}
            onKeyDown={(e) => {
              if (tenantId && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
              !tenantId
                ? 'cursor-not-allowed opacity-60 border-fc-border bg-slate-100'
                : dragging
                  ? 'cursor-pointer border-fc-primary bg-fc-primary-soft/70'
                  : 'cursor-pointer border-fc-border bg-fc-canvas hover:border-fc-primary/60'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              disabled={!tenantId}
              onChange={handleFileChange}
              className="hidden"
              data-testid="roster-csv-input"
            />
            <UploadCloud className="mx-auto h-10 w-10 text-fc-primary mb-3" />
            <p className="text-sm font-semibold text-slate-900">
              {selectedFile
                ? selectedFile.name
                : 'Drag and drop sample-students.csv'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Columns: registerNo, name, email, department, batch, section
            </p>
            {selectedFile && (
              <p className="mt-2 text-xs font-mono text-fc-primary">
                {(selectedFile.size / 1024).toFixed(1)} KB selected
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Default Batch ID
              </label>
              <input
                type="text"
                aria-label="Default Batch ID"
                disabled={!tenantId}
                value={defaultBatchId}
                onChange={(e) => {
                  setDefaultBatchId(e.target.value);
                }}
                placeholder="Optional (e.g. batch-2026)"
                className="mt-1 w-full rounded-xl border border-fc-border bg-white px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Default Section ID
              </label>
              <input
                type="text"
                aria-label="Default Section ID"
                disabled={!tenantId}
                value={defaultSectionId}
                onChange={(e) => {
                  setDefaultSectionId(e.target.value);
                }}
                placeholder="Optional (e.g. sec-a)"
                className="mt-1 w-full rounded-xl border border-fc-border bg-white px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none disabled:bg-slate-100"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              disabled={!tenantId}
              checked={sendInvitationEmails}
              onChange={(e) => {
                setSendInvitationEmails(e.target.checked);
              }}
              className="h-4 w-4 rounded border-fc-border text-fc-primary focus:ring-fc-primary"
            />
            <span>Send activation invitation emails after import</span>
          </label>

          {isPreviewStale && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
            >
              Import options or tenant changed since the last preview. Re-run preview to lock settings before committing.
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              {errorMessage}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              variant="secondary"
              disabled={!tenantId || !selectedFile || previewLoading}
              onClick={() => {
                if (selectedFile) {
                  void runPreview(selectedFile);
                }
              }}
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>{previewLoading ? 'Analyzing...' : 'Re-run Preview'}</span>
            </Button>
            <Button
              variant="primary"
              disabled={
                !tenantId ||
                !preview ||
                !previewLock ||
                isPreviewStale ||
                preview.validCount === 0 ||
                preview.quota.exceedsQuota ||
                commitLoading
              }
              onClick={() => {
                void handleCommit();
              }}
            >
              <span>{commitLoading ? 'Committing...' : 'Commit Import'}</span>
            </Button>
          </div>
        </Card>

        <Card className="lg:col-span-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                2. Dry-Run Preview Report
              </h2>
              <p className="text-xs text-slate-500">
                Zero database writes occur during preview
              </p>
            </div>
            {preview && (
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success">{preview.validCount} Valid</Badge>
                <Badge variant="warning">{totalDuplicates} Duplicate</Badge>
                <Badge variant="danger">{preview.malformedCount} Errors</Badge>
              </div>
            )}
          </div>

          {!preview ? (
            <div className="rounded-2xl border border-dashed border-fc-border bg-fc-canvas p-10 text-center text-xs text-slate-500">
              Select a `.csv` file to inspect valid, duplicate, and error rows before committing.
            </div>
          ) : (
            <>
              <div
                className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
                  preview.quota.exceedsQuota
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : 'border-fc-border bg-fc-canvas text-slate-700'
                }`}
              >
                <span>
                  Seat Quota:{' '}
                  <strong>
                    {preview.quota.activeUsersCurrent} /{' '}
                    {preview.quota.activeUsersLimit}
                  </strong>{' '}
                  used ({preview.quota.remainingSeats} remaining)
                </span>
                {preview.quota.exceedsQuota && (
                  <Badge variant="danger">Exceeds Seat Quota</Badge>
                )}
              </div>

              <div
                role="tablist"
                aria-label="Preview row categories"
                className="flex flex-wrap gap-2 border-b border-fc-border pb-3"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'valid'}
                  onClick={() => {
                    setActiveTab('valid');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                    activeTab === 'valid'
                      ? 'bg-emerald-50 text-fc-success border border-emerald-200'
                      : 'text-slate-600 hover:bg-fc-canvas'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Valid Rows ({preview.validCount})</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'duplicate'}
                  onClick={() => {
                    setActiveTab('duplicate');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                    activeTab === 'duplicate'
                      ? 'bg-amber-50 text-amber-700 border border-amber-200'
                      : 'text-slate-600 hover:bg-fc-canvas'
                  }`}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Duplicates ({totalDuplicates})</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'error'}
                  onClick={() => {
                    setActiveTab('error');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                    activeTab === 'error'
                      ? 'bg-red-50 text-fc-danger border border-red-200'
                      : 'text-slate-600 hover:bg-fc-canvas'
                  }`}
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Error Rows ({preview.malformedCount})</span>
                </button>
              </div>

              <div className="overflow-x-auto max-h-80 border border-fc-border rounded-xl">
                {activeTab === 'valid' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-fc-canvas text-slate-500 border-b border-fc-border">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Row</th>
                        <th className="px-3 py-2.5 font-semibold">Register No</th>
                        <th className="px-3 py-2.5 font-semibold">Name</th>
                        <th className="px-3 py-2.5 font-semibold">Email</th>
                        <th className="px-3 py-2.5 font-semibold">Cohort</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-fc-border">
                      {preview.validRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-3 py-6 text-center text-slate-400"
                          >
                            No valid rows detected.
                          </td>
                        </tr>
                      ) : (
                        preview.validRows.map((row) => (
                          <tr key={row.rowNumber}>
                            <td className="px-3 py-2 font-mono text-slate-500">
                              #{row.rowNumber}
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                              {row.registerNo}
                            </td>
                            <td className="px-3 py-2 text-slate-800">
                              {row.displayName}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {row.email}
                            </td>
                            <td className="px-3 py-2 text-slate-500">
                              {[row.department, row.batch, row.section]
                                .filter(Boolean)
                                .join(' · ') || '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}

                {activeTab !== 'valid' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-fc-canvas text-slate-500 border-b border-fc-border">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Row</th>
                        <th className="px-3 py-2.5 font-semibold">Register No</th>
                        <th className="px-3 py-2.5 font-semibold">Email</th>
                        <th className="px-3 py-2.5 font-semibold">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-fc-border">
                      {(activeTab === 'duplicate'
                        ? duplicateIssues
                        : preview.malformedRows
                      ).length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="px-3 py-6 text-center text-slate-400"
                          >
                            No rows in this category.
                          </td>
                        </tr>
                      ) : (
                        (activeTab === 'duplicate'
                          ? duplicateIssues
                          : preview.malformedRows
                        ).map((issue, idx) => (
                          <tr key={`${issue.rowNumber}-${idx}`}>
                            <td className="px-3 py-2 font-mono text-slate-500">
                              #{issue.rowNumber}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-800">
                              {issue.registerNo ?? '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {issue.email ?? '—'}
                            </td>
                            <td className="px-3 py-2 text-red-700 font-medium">
                              {issue.reason}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {commitResult && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-emerald-900">
                  Import Queued: <span className="font-mono">{commitResult.importId}</span>
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void handleCheckStatus();
                  }}
                >
                  Check Job Status
                </Button>
              </div>
              <p className="text-emerald-800">
                Idempotency-Key: <span className="font-mono">{commitResult.idempotencyKey}</span>
              </p>
              {jobStatus && (
                <pre className="mt-2 rounded-lg bg-white/80 p-2.5 text-[11px] font-mono text-slate-800 overflow-x-auto">
                  {JSON.stringify(jobStatus, null, 2)}
                </pre>
              )}
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}

export default RosterImportPage;
