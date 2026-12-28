import { type Tenant, TenantStatus } from '@fun-code/contracts';
import { type BadgeVariant, Badge, Button, Card } from '@fun-code/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
} from 'lucide-react';
import { type FormEvent, type ReactElement, useMemo, useState } from 'react';
import { AppShell } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { isGlobalAdminRole } from '../../lib/apiClient';
import {
  createTenant,
  fetchTenantUsage,
  listTenants,
  type TenantQuotaSnapshot,
  updateTenantStatus,
} from './adminApi';

function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getQuotaAlertLevel(percent: number): {
  variant: BadgeVariant;
  barClass: string;
  label: string;
} {
  if (percent >= 100) {
    return {
      variant: 'danger',
      barClass: 'bg-fc-danger',
      label: '100% Limit Reached',
    };
  }
  if (percent >= 85) {
    return {
      variant: 'warning',
      barClass: 'bg-orange-500',
      label: '85% High Alert',
    };
  }
  if (percent >= 70) {
    return {
      variant: 'warning',
      barClass: 'bg-fc-warning',
      label: '70% Warning',
    };
  }
  return {
    variant: 'success',
    barClass: 'bg-fc-primary',
    label: 'Healthy',
  };
}

function formatStorageBytes(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  if (mib >= 1024) {
    return `${(mib / 1024).toFixed(2)} GiB`;
  }
  return `${mib.toFixed(1)} MiB`;
}

export function TenantManagementPage(): ReactElement {
  const { firebaseUser, user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const globalAdmin = isGlobalAdminRole(user);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TenantStatus>('ALL');
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [newDomain, setNewDomain] = useState('');
  const [newPlan, setNewPlan] = useState('college-pro');
  const [createError, setCreateError] = useState<string | null>(null);
  const [submittingCreate, setSubmittingCreate] = useState(false);

  const [statusTarget, setStatusTarget] = useState<{
    tenant: Tenant;
    nextStatus: TenantStatus;
  } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [submittingStatus, setSubmittingStatus] = useState(false);

  const tenantsQuery = useQuery({
    queryKey: ['platform-tenants-management'],
    queryFn: () => listTenants({ limit: 50 }, firebaseUser),
    enabled: globalAdmin && Boolean(firebaseUser),
    retry: false,
  });

  const tenants: Tenant[] = useMemo(
    () => tenantsQuery.data?.items ?? [],
    [tenantsQuery.data],
  );

  const activeQuotaTenantId = selectedTenantId ?? tenants[0]?.id ?? null;

  const usageQuery = useQuery<TenantQuotaSnapshot>({
    queryKey: ['tenant-quota-usage', activeQuotaTenantId],
    queryFn: () =>
      fetchTenantUsage(activeQuotaTenantId ?? '', firebaseUser),
    enabled: globalAdmin && Boolean(activeQuotaTenantId) && Boolean(firebaseUser),
    retry: false,
  });

  const filteredTenants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
      );
    });
  }, [search, statusFilter, tenants]);

  const handleCreateTenant = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!globalAdmin) {
      return;
    }
    setCreateError(null);
    setSubmittingCreate(true);
    const resolvedSlug = newSlug.trim() || slugify(newName);
    const idemKey = `create-tenant:${resolvedSlug}:${newPlan}:${newName.trim()}`;
    try {
      const created = await createTenant(
        {
          name: newName.trim(),
          slug: resolvedSlug,
          domain: newDomain.trim() || undefined,
          plan: newPlan,
        },
        idemKey,
        firebaseUser,
      );
      setCreateOpen(false);
      setNewName('');
      setNewSlug('');
      setSlugManuallyEdited(false);
      setNewDomain('');
      setSelectedTenantId(created.id);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['platform-tenants-management'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['admin-tenants-list'],
        }),
      ]);
      toast({
        variant: 'success',
        title: 'Tenant Created',
        description: `${created.name} (${created.slug}) is now active.`,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to create tenant.';
      setCreateError(msg);
      toast({
        variant: 'error',
        title: 'Create Failed',
        description: msg,
      });
    } finally {
      setSubmittingCreate(false);
    }
  };

  const handleConfirmStatusChange = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!statusTarget || !globalAdmin) {
      return;
    }
    setStatusError(null);
    setSubmittingStatus(true);
    const idemKey = `tenant-status:${statusTarget.tenant.id}:${statusTarget.tenant.status}:${statusTarget.nextStatus}:${statusReason.trim()}`;
    try {
      const updated = await updateTenantStatus(
        statusTarget.tenant.id,
        {
          status: statusTarget.nextStatus,
          reason: statusReason.trim(),
        },
        idemKey,
        firebaseUser,
      );
      setStatusTarget(null);
      setStatusReason('');
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['platform-tenants-management'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['admin-tenants-list'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['tenant-quota-usage', updated.id],
        }),
      ]);
      toast({
        variant: 'success',
        title: 'Tenant Status Updated',
        description: `${updated.name} is now ${updated.status}.`,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to update status.';
      setStatusError(msg);
      toast({
        variant: 'error',
        title: 'Status Update Failed',
        description: msg,
      });
    } finally {
      setSubmittingStatus(false);
    }
  };

  const quotaBars = useMemo(() => {
    const q = usageQuery.data;
    if (!q) {
      return [];
    }
    return [
      {
        key: 'activeUsers',
        label: 'Student & Staff Seats',
        currentText: `${q.usage.activeUsersCount.toLocaleString()} / ${q.quotas.activeUsers.toLocaleString()}`,
        percent: q.utilizationPercent.activeUsers,
      },
      {
        key: 'submissions',
        label: 'Monthly Submissions',
        currentText: `${q.usage.submissionsCount.toLocaleString()} / ${q.quotas.submissions.toLocaleString()}`,
        percent: q.utilizationPercent.submissions,
      },
      {
        key: 'aiRequests',
        label: 'AI Tutor Tokens / Requests',
        currentText: `${q.usage.aiRequestsCount.toLocaleString()} / ${q.quotas.aiRequests.toLocaleString()}`,
        percent: q.utilizationPercent.aiRequests,
      },
      {
        key: 'storageBytes',
        label: 'Artifact Storage',
        currentText: `${formatStorageBytes(q.usage.storageBytesUsed)} / ${formatStorageBytes(q.quotas.storageBytes)}`,
        percent: q.utilizationPercent.storageBytes,
      },
    ];
  }, [usageQuery.data]);

  return (
    <AppShell
      tenantId={null}
      topNavTitle="Tenant & Quota Management"
      topNavSubtitle="Create, suspend, or restore college tenants and monitor 70% / 85% / 100% quota alerts"
      topNavActions={
        <Button
          variant="primary"
          size="sm"
          disabled={!globalAdmin}
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          <span>Create College Tenant</span>
        </Button>
      }
    >
      {!globalAdmin && (
        <Card role="alert" className="border-red-200 bg-red-50/80">
          <p className="text-xs font-semibold text-red-900">
            Super Admin or Platform Admin global role is required to manage college tenants.
          </p>
        </Card>
      )}

      {tenantsQuery.error && (
        <Card role="alert" className="border-red-200 bg-red-50/80">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-red-900">
              {tenantsQuery.error instanceof Error
                ? tenantsQuery.error.message
                : 'Unable to load tenants from API.'}
            </p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void tenantsQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-52">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                placeholder="Search college by name or slug..."
                className="w-full rounded-xl border border-fc-border bg-white pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter tenants by status"
              value={statusFilter}
              onChange={(e) => {
                const statusMap: Record<string, TenantStatus | undefined> = {
                  [TenantStatus.ACTIVE]: TenantStatus.ACTIVE,
                  [TenantStatus.SUSPENDED]: TenantStatus.SUSPENDED,
                  [TenantStatus.ARCHIVED]: TenantStatus.ARCHIVED,
                };
                setStatusFilter(statusMap[e.target.value] ?? 'ALL');
              }}
              className="rounded-xl border border-fc-border bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-fc-primary focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value={TenantStatus.ACTIVE}>Active</option>
              <option value={TenantStatus.SUSPENDED}>Suspended</option>
              <option value={TenantStatus.ARCHIVED}>Archived</option>
            </select>
          </div>

          <div className="space-y-3">
            {filteredTenants.length === 0 ? (
              <div className="rounded-xl border border-dashed border-fc-border p-8 text-center text-xs text-slate-500">
                {tenantsQuery.isLoading
                  ? 'Loading tenants...'
                  : 'No tenants match the current filter.'}
              </div>
            ) : (
              filteredTenants.map((tenant) => {
                const statusBadge: BadgeVariant =
                  tenant.status === TenantStatus.ACTIVE
                    ? 'success'
                    : tenant.status === TenantStatus.SUSPENDED
                      ? 'danger'
                      : 'warning';
                const isSelected = activeQuotaTenantId === tenant.id;
                return (
                  <div
                    key={tenant.id}
                    className={`rounded-2xl border p-4 transition-colors ${
                      isSelected
                        ? 'border-fc-primary bg-fc-primary-soft/30'
                        : 'border-fc-border bg-fc-canvas/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-fc-border text-fc-primary">
                          <Building2 className="h-5 w-5" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-display text-sm font-bold text-slate-900 truncate">
                              {tenant.name}
                            </p>
                            <Badge variant={statusBadge}>{tenant.status}</Badge>
                            <Badge variant="indigo">{tenant.plan}</Badge>
                          </div>
                          <p className="text-xs font-mono text-slate-500">
                            {tenant.slug}
                            {tenant.domain ? ` · ${tenant.domain}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setSelectedTenantId(tenant.id);
                          }}
                        >
                          View Quotas
                        </Button>
                        {tenant.status === TenantStatus.ACTIVE ? (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              setStatusError(null);
                              setStatusReason('');
                              setStatusTarget({
                                tenant,
                                nextStatus: TenantStatus.SUSPENDED,
                              });
                            }}
                          >
                            <PauseCircle className="h-3.5 w-3.5" />
                            <span>Suspend</span>
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setStatusError(null);
                              setStatusReason('');
                              setStatusTarget({
                                tenant,
                                nextStatus: TenantStatus.ACTIVE,
                              });
                            }}
                          >
                            <PlayCircle className="h-3.5 w-3.5" />
                            <span>Restore</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <Card className="lg:col-span-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Quota & Metering Utilization
              </h2>
              <p className="text-xs text-slate-500">
                {activeQuotaTenantId
                  ? `Active tenant: ${activeQuotaTenantId}`
                  : 'Select a tenant to inspect quotas'}
              </p>
            </div>
            {usageQuery.data && (
              <Badge variant="indigo">{usageQuery.data.plan}</Badge>
            )}
          </div>

          {usageQuery.error ? (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800 space-y-2"
            >
              <p>
                {usageQuery.error instanceof Error
                  ? usageQuery.error.message
                  : 'Unable to load tenant quota metrics.'}
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void usageQuery.refetch();
                }}
              >
                Retry Quotas
              </Button>
            </div>
          ) : quotaBars.length === 0 ? (
            <div className="rounded-xl border border-dashed border-fc-border p-8 text-center text-xs text-slate-500">
              {usageQuery.isLoading
                ? 'Loading quota usage...'
                : 'Select a tenant to load live Seats, Submissions, AI Tokens, and Storage quotas.'}
            </div>
          ) : (
            <div className="space-y-4">
              {quotaBars.map((bar) => {
                const alert = getQuotaAlertLevel(bar.percent);
                return (
                  <div key={bar.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800">
                        {bar.label}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-slate-500">
                          {bar.currentText}
                        </span>
                        <Badge variant={alert.variant}>
                          {bar.percent >= 70 && (
                            <AlertTriangle className="h-3 w-3" />
                          )}
                          <span>
                            {bar.percent.toFixed(0)}% · {alert.label}
                          </span>
                        </Badge>
                      </div>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 border border-fc-border overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${alert.barClass}`}
                        style={{
                          width: `${Math.min(100, Math.max(0, bar.percent))}%`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create College Tenant"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <Card className="w-full max-w-md space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-900">
              Create College Tenant
            </h3>
            <form
              onSubmit={(e) => {
                void handleCreateTenant(e);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Institution Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={newName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setNewName(nextName);
                    if (!slugManuallyEdited) {
                      setNewSlug(slugify(nextName));
                    }
                  }}
                  placeholder="PSG College of Technology"
                  className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Tenant Slug
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={newSlug}
                  onChange={(e) => {
                    setSlugManuallyEdited(true);
                    setNewSlug(slugify(e.target.value));
                  }}
                  placeholder="psg-tech"
                  className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs font-mono text-slate-900 focus:border-fc-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Domain (Optional)
                </label>
                <input
                  type="text"
                  value={newDomain}
                  onChange={(e) => {
                    setNewDomain(e.target.value);
                  }}
                  placeholder="psgtech.edu"
                  className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Plan Tier
                </label>
                <select
                  value={newPlan}
                  onChange={(e) => {
                    setNewPlan(e.target.value);
                  }}
                  className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                >
                  <option value="spark-free">spark-free (250 seats)</option>
                  <option value="college-pro">college-pro (5,000 seats)</option>
                  <option value="enterprise">enterprise (50,000 seats)</option>
                </select>
              </div>
              {createError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                >
                  {createError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setCreateOpen(false);
                    setCreateError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={submittingCreate}
                >
                  {submittingCreate ? 'Creating...' : 'Create Tenant'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {statusTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Update Tenant Status"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <Card className="w-full max-w-md space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-900">
              {statusTarget.nextStatus === TenantStatus.SUSPENDED
                ? `Suspend ${statusTarget.tenant.name}`
                : `Restore ${statusTarget.tenant.name}`}
            </h3>
            <form
              onSubmit={(e) => {
                void handleConfirmStatusChange(e);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Audit Reason (min 5 characters)
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={statusReason}
                  onChange={(e) => {
                    setStatusReason(e.target.value);
                  }}
                  placeholder="Document reason for tenant status transition..."
                  className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                />
              </div>
              {statusError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                >
                  {statusError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setStatusTarget(null);
                    setStatusError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={
                    statusTarget.nextStatus === TenantStatus.SUSPENDED
                      ? 'danger'
                      : 'primary'
                  }
                  disabled={submittingStatus || statusReason.trim().length < 5}
                >
                  {submittingStatus ? 'Saving...' : 'Confirm'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </AppShell>
  );
}

export default TenantManagementPage;
