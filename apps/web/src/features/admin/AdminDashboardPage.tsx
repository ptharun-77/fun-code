import {
  type PlatformAnalyticsOverviewSnapshot,
  Role,
  type Tenant,
  type TenantAnalyticsOverviewSnapshot,
} from '@fun-code/contracts';
import { Badge, Button, Card } from '@fun-code/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  Award,
  Building2,
  Code2,
  Download,
  GraduationCap,
  RefreshCw,
  TrendingUp,
  Users,
} from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell, TenantScopeSelect } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  getActiveMemberships,
  isGlobalAdminRole,
  resolveActiveTenantIdForRoles,
} from '../../lib/apiClient';
import { downloadCsvFile } from '../../lib/csv';
import {
  exportPlatformOverviewCsv,
  exportTenantOverviewCsv,
  fetchPlatformOverview,
  fetchTenantOverview,
  listTenants,
} from './adminApi';

const ADMIN_DASHBOARD_ROLES = [
  Role.COLLEGE_ADMIN,
  Role.COLLEGE_COORDINATOR,
] as const;

interface AnalyticsChartPoint {
  label: string;
  primary: number;
  secondary: number;
}

function asOptional<T>(value: T): T | undefined {
  return value;
}

function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

function YellowMascotBadge(): ReactElement {
  return (
    <div
      title="FUN CODE Mascot"
      className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 border border-amber-200 shadow-sm"
    >
      <svg
        viewBox="0 0 48 48"
        className="h-9 w-9"
        aria-hidden="true"
      >
        <circle cx="24" cy="24" r="18" fill="#FFB800" />
        <circle cx="18" cy="20" r="2.6" fill="#1E1B4B" />
        <circle cx="30" cy="20" r="2.6" fill="#1E1B4B" />
        <circle cx="18.8" cy="19.2" r="0.8" fill="#FFFFFF" />
        <circle cx="30.8" cy="19.2" r="0.8" fill="#FFFFFF" />
        <path
          d="M17 28c2.2 3 11.8 3 14 0"
          fill="none"
          stroke="#1E1B4B"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx="13.5" cy="25" r="2.4" fill="#FF8A65" opacity="0.65" />
        <circle cx="34.5" cy="25" r="2.4" fill="#FF8A65" opacity="0.65" />
      </svg>
    </div>
  );
}

interface RankedInstitutionItem {
  id: string;
  name: string;
  score: number | null;
  secondaryLabel: string;
}

export function AdminDashboardPage(): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const { toast } = useToast();
  const globalAdmin = isGlobalAdminRole(user);

  const activeAdminMemberships = useMemo(
    () =>
      getActiveMemberships(user, memberships).filter((m) =>
        (ADMIN_DASHBOARD_ROLES as readonly Role[]).includes(m.role),
      ),
    [memberships, user],
  );

  const defaultTenantId = resolveActiveTenantIdForRoles(
    user,
    memberships,
    ADMIN_DASHBOARD_ROLES,
  );
  const [selectedScope, setSelectedScope] = useState<string>(
    globalAdmin ? '__platform__' : (defaultTenantId ?? ''),
  );

  const tenantsQuery = useQuery({
    queryKey: ['admin-tenants-list'],
    queryFn: () => listTenants({ limit: 50 }, firebaseUser),
    enabled: globalAdmin && Boolean(firebaseUser),
    retry: false,
  });

  const isPlatformScope = globalAdmin && selectedScope === '__platform__';

  const activeTenantId = useMemo(() => {
    if (isPlatformScope) {
      return null;
    }
    const candidate = selectedScope.trim() || defaultTenantId || '';
    if (!candidate) {
      return null;
    }
    if (globalAdmin) {
      return candidate;
    }
    return activeAdminMemberships.some((m) => m.tenantId === candidate)
      ? candidate
      : null;
  }, [
    activeAdminMemberships,
    defaultTenantId,
    globalAdmin,
    isPlatformScope,
    selectedScope,
  ]);

  const platformQuery = useQuery<PlatformAnalyticsOverviewSnapshot>({
    queryKey: ['analytics-platform-overview'],
    queryFn: () => fetchPlatformOverview(firebaseUser),
    enabled: isPlatformScope && Boolean(firebaseUser),
    retry: false,
  });

  const tenantQuery = useQuery<TenantAnalyticsOverviewSnapshot>({
    queryKey: ['analytics-tenant-overview', activeTenantId],
    queryFn: () => fetchTenantOverview(activeTenantId ?? '', firebaseUser),
    enabled: !isPlatformScope && Boolean(activeTenantId) && Boolean(firebaseUser),
    retry: false,
  });

  const activeError = isPlatformScope ? platformQuery.error : tenantQuery.error;
  const activeLoading = isPlatformScope
    ? platformQuery.isLoading
    : tenantQuery.isLoading;

  const effectivePlatform: PlatformAnalyticsOverviewSnapshot | null =
    platformQuery.data ?? null;
  const effectiveTenant: TenantAnalyticsOverviewSnapshot | null =
    tenantQuery.data ?? null;

  const kpis = useMemo(() => {
    if (isPlatformScope) {
      const p = effectivePlatform;
      const kpisRaw = p ? asOptional(p.globalKpis) : undefined;
      const totalStudents = kpisRaw?.totalStudents ?? 0;
      const activeStudents = kpisRaw?.activeStudents ?? 0;
      const activePct =
        totalStudents > 0
          ? Math.round((activeStudents / totalStudents) * 1000) / 10
          : 0;
      return {
        totalStudents,
        activeStudents,
        activePct,
        thirdCount: kpisRaw?.totalTenants ?? 0,
        thirdLabel: 'Colleges',
        thirdDetail: `${kpisRaw?.activeTenants ?? 0} active tenants`,
        submissions: kpisRaw?.totalSubmissionsProcessed ?? 0,
        passRate: kpisRaw?.avgPassRate ?? 0,
      };
    }

    const t = effectiveTenant;
    const totalStudents = t?.totalStudents ?? 0;
    const activeStudents = t?.activeStudents ?? 0;
    const activePct =
      totalStudents > 0
        ? Math.round((activeStudents / totalStudents) * 1000) / 10
        : 0;
    const batchCount = Object.keys(t?.batchHeatmaps ?? {}).length;
    const totalSubs = t?.totalSubmissionsProcessed ?? 0;
    const acceptedSubs = t?.acceptedSubmissionsProcessed ?? 0;
    const passRate =
      totalSubs > 0 ? Math.round((acceptedSubs / totalSubs) * 1000) / 10 : 0;

    return {
      totalStudents,
      activeStudents,
      activePct,
      thirdCount: batchCount,
      thirdLabel: 'Batches',
      thirdDetail: `${Object.keys(t?.departmentHeatmaps ?? {}).length} departments`,
      submissions: totalSubs,
      passRate,
    };
  }, [effectivePlatform, effectiveTenant, isPlatformScope]);

  const chartSeriesMeta = useMemo<{
    points: AnalyticsChartPoint[];
    primaryLabel: string;
    secondaryLabel: string;
    heading: string;
    subtitle: string;
  }>(() => {
    if (isPlatformScope) {
      const colleges =
        effectivePlatform?.topColleges && effectivePlatform.topColleges.length > 0
          ? effectivePlatform.topColleges
          : Object.values(effectivePlatform?.tenantSummaries ?? {});
      return {
        heading: 'Platform Cohort Comparison',
        subtitle:
          'Measured active vs enrolled students per college (current snapshot; multi-period history not yet collected)',
        primaryLabel: 'Active Students',
        secondaryLabel: 'Total Students',
        points: colleges.map((c) => ({
          label: c.tenantName,
          primary: c.activeStudents,
          secondary: c.totalStudents,
        })),
      };
    }

    if (!effectiveTenant) {
      return {
        heading: 'Cohort Skill & Learner Breakdown',
        subtitle:
          'Measured cohort telemetry (multi-period historical series not yet collected)',
        primaryLabel: 'Learners',
        secondaryLabel: 'Avg Mastery (%)',
        points: [],
      };
    }

    const batchEntries = Object.entries(
      asOptional(effectiveTenant.batchHeatmaps) ?? {},
    );
    if (batchEntries.length > 0) {
      return {
        heading: 'Batch Mastery & Learner Breakdown',
        subtitle:
          'Measured learners vs average mastery per batch (current snapshot; multi-period history not yet collected)',
        primaryLabel: 'Active Learners',
        secondaryLabel: 'Avg Mastery (%)',
        points: batchEntries.map(([batchId, skillMap]) => {
          const cells = Object.values(asOptional(skillMap) ?? {});
          const avgMastery =
            cells.length > 0
              ? Math.round(
                  (cells.reduce((acc, c) => acc + c.avgMastery, 0) /
                    cells.length) *
                    10,
                ) / 10
              : 0;
          const learners = cells.reduce(
            (max, c) => Math.max(max, c.learnerCount),
            0,
          );
          return {
            label: batchId,
            primary: learners,
            secondary: avgMastery,
          };
        }),
      };
    }

    return {
      heading: 'Skill Gap & Learner Breakdown',
      subtitle:
        'Measured learners vs average mastery per skill (current snapshot; multi-period history not yet collected)',
      primaryLabel: 'Learners',
      secondaryLabel: 'Avg Mastery (%)',
      points: (asOptional(effectiveTenant.skillGapHeatmap) ?? []).map((entry) => ({
        label: entry.skillId,
        primary: entry.learnerCount,
        secondary: entry.avgMastery,
      })),
    };
  }, [effectivePlatform, effectiveTenant, isPlatformScope]);

  const rankedItems: RankedInstitutionItem[] = useMemo(() => {
    if (isPlatformScope) {
      return (effectivePlatform?.topColleges ?? []).map((college) => ({
        id: college.tenantId,
        name: college.tenantName,
        score: college.cpiScore ?? college.avgGrowthScore,
        secondaryLabel: `${formatCount(college.activeStudents)}/${formatCount(college.totalStudents)} active`,
      }));
    }

    if (!effectiveTenant) {
      return [];
    }

    const batchEntries = Object.entries(
      asOptional(effectiveTenant.batchHeatmaps) ?? {},
    );
    return batchEntries
      .map(([batchId, skillMap]) => {
        const cells = Object.values(asOptional(skillMap) ?? {});
        const avg =
          cells.length > 0
            ? Math.round(
                (cells.reduce((acc, c) => acc + c.avgMastery, 0) /
                  cells.length) *
                  10,
              ) / 10
            : 0;
        const learners = cells.reduce(
          (max, c) => Math.max(max, c.learnerCount),
          0,
        );
        return {
          id: batchId,
          name: batchId,
          score: avg,
          secondaryLabel: `${learners} active learners`,
        };
      })
      .sort((a, b) => b.score - a.score);
  }, [effectivePlatform, effectiveTenant, isPlatformScope]);

  const scopeOptions: Array<{ id: string; name: string }> = useMemo(() => {
    const options: Array<{ id: string; name: string }> = [];
    if (globalAdmin) {
      options.push({ id: '__platform__', name: 'All Colleges (Platform)' });
      const fetchedTenants: Tenant[] = tenantsQuery.data?.items ?? [];
      for (const t of fetchedTenants) {
        options.push({ id: t.id, name: t.name });
      }
      return options;
    }

    for (const m of activeAdminMemberships) {
      options.push({ id: m.tenantId, name: m.tenantId });
    }
    return options;
  }, [activeAdminMemberships, globalAdmin, tenantsQuery.data]);

  const missingTenantContext = !isPlatformScope && !activeTenantId;

  const handleExportCsv = async (): Promise<void> => {
    try {
      if (isPlatformScope) {
        const csv = await exportPlatformOverviewCsv(firebaseUser);
        downloadCsvFile('platform-analytics.csv', csv);
        toast({
          variant: 'success',
          title: 'Platform CSV Exported',
          description: 'Downloaded global platform analytics snapshot.',
        });
        return;
      }

      if (!activeTenantId) {
        toast({
          variant: 'warning',
          title: 'Active tenant required',
          description: 'No verified active tenant membership is available for export.',
        });
        return;
      }

      const csv = await exportTenantOverviewCsv(activeTenantId, firebaseUser);
      downloadCsvFile(`tenant-${activeTenantId}-analytics.csv`, csv);
      toast({
        variant: 'success',
        title: 'CSV Exported',
        description: `Downloaded analytics snapshot for ${activeTenantId}.`,
      });
    } catch (err: unknown) {
      toast({
        variant: 'error',
        title: 'Export Failed',
        description:
          err instanceof Error ? err.message : 'Unable to export analytics CSV.',
      });
    }
  };

  return (
    <AppShell
      tenantId={isPlatformScope ? null : (activeTenantId ?? null)}
      topNavTitle={
        isPlatformScope
          ? 'Platform Analytics Dashboard'
          : 'College Analytics Dashboard'
      }
      topNavSubtitle="Materialized KPI snapshots, 30-day active counts, and normalized Performance Index"
      topNavActions={
        <div className="flex flex-wrap items-center gap-2">
          <TenantScopeSelect
            activeTenantId={isPlatformScope ? '__platform__' : (activeTenantId ?? '')}
            options={scopeOptions}
            onChange={(next) => {
              setSelectedScope(next);
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={missingTenantContext}
            onClick={() => {
              if (isPlatformScope) {
                void platformQuery.refetch();
              } else if (activeTenantId) {
                void tenantQuery.refetch();
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={missingTenantContext}
            onClick={() => {
              void handleExportCsv();
            }}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </Button>
        </div>
      }
    >
      {missingTenantContext && (
        <Card role="alert" className="border-red-200 bg-red-50/80">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-fc-danger shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-red-900">
                Active tenant membership required
              </p>
              <p className="text-xs text-red-800">
                No active College Admin or Coordinator membership was found for your account. Analytics remain unavailable until a tenant membership is active.
              </p>
            </div>
          </div>
        </Card>
      )}

      {activeError && !missingTenantContext && (
        <Card role="alert" className="border-red-200 bg-red-50/80">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-red-900">
                Failed to load live analytics from API
              </p>
              <p className="text-xs text-red-800">
                {activeError instanceof Error
                  ? activeError.message
                  : 'Unable to reach analytics service.'}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (isPlatformScope) {
                  void platformQuery.refetch();
                } else {
                  void tenantQuery.refetch();
                }
              }}
            >
              Retry
            </Button>
          </div>
        </Card>
      )}

      {/* Top 4 KPI Cards */}
      <section
        aria-label="Key Performance Indicators"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5"
      >
        <Card className="flex items-start justify-between">
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Total Students
            </p>
            <p className="font-display text-3xl font-bold text-slate-900">
              {activeLoading ? '—' : formatCount(kpis.totalStudents)}
            </p>
            <Badge variant="success">
              <TrendingUp className="h-3 w-3" />
              <span>Enrolled roster</span>
            </Badge>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-fc-primary-soft text-fc-primary">
            <Users className="h-5 w-5" />
          </span>
        </Card>

        <Card className="flex items-start justify-between">
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Active Students
            </p>
            <p className="font-display text-3xl font-bold text-slate-900">
              {activeLoading ? '—' : formatCount(kpis.activeStudents)}
            </p>
            <Badge variant="sky">{kpis.activePct}% active (30d)</Badge>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-sky-50 text-fc-sky">
            <Activity className="h-5 w-5" />
          </span>
        </Card>

        <Card className="flex items-start justify-between">
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              {kpis.thirdLabel}
            </p>
            <p className="font-display text-3xl font-bold text-slate-900">
              {activeLoading ? '—' : formatCount(kpis.thirdCount)}
            </p>
            <Badge variant="indigo">{kpis.thirdDetail}</Badge>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-fc-success">
            <Building2 className="h-5 w-5" />
          </span>
        </Card>

        <Card className="flex items-start justify-between">
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Submissions
            </p>
            <p className="font-display text-3xl font-bold text-slate-900">
              {activeLoading ? '—' : formatCount(kpis.submissions)}
            </p>
            <Badge variant="warning">{kpis.passRate}% pass rate</Badge>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Code2 className="h-5 w-5" />
          </span>
        </Card>
      </section>

      {/* Bottom Split: Measured Breakdown Chart (Left) & Top Ranked Card (Right) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {chartSeriesMeta.heading}
              </h2>
              <p className="text-xs text-slate-500">
                {chartSeriesMeta.subtitle}
              </p>
            </div>
            <Badge variant="indigo">Measured Snapshot</Badge>
          </div>

          {chartSeriesMeta.points.length === 0 ? (
            <div className="h-72 w-full rounded-xl border border-dashed border-fc-border bg-fc-canvas flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">
                No measured breakdown data materialized yet
              </p>
              <p>
                Historical multi-week trend points are only displayed once backed by real backend snapshots.
              </p>
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={chartSeriesMeta.points}
                  margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#ECEEF8" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#64748B', fontSize: 12 }}
                    axisLine={{ stroke: '#ECEEF8' }}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fill: '#6C5CE7', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fill: '#38BDF8', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '12px',
                      borderColor: '#ECEEF8',
                      boxShadow: '0 4px 20px -2px rgba(108, 92, 231, 0.12)',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="primary"
                    name={chartSeriesMeta.primaryLabel}
                    stroke="#6C5CE7"
                    strokeWidth={3}
                    dot={{ r: 4, fill: '#6C5CE7' }}
                    activeDot={{ r: 6 }}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="secondary"
                    name={chartSeriesMeta.secondaryLabel}
                    stroke="#38BDF8"
                    strokeWidth={3}
                    dot={{ r: 4, fill: '#38BDF8' }}
                    activeDot={{ r: 6 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-5 relative flex flex-col justify-between space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {isPlatformScope ? 'Top Colleges' : 'Top Batches'}
              </h2>
              <p className="text-xs text-slate-500">
                Normalized Performance Index ranking
              </p>
            </div>
            <YellowMascotBadge />
          </div>

          {rankedItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-fc-border bg-fc-canvas p-6 text-center text-xs text-slate-500">
              No ranked institutions or cohorts materialized yet.
            </div>
          ) : (
            <ul className="space-y-3">
              {rankedItems.slice(0, 5).map((item, idx) => {
                const scoreVal = item.score ?? 0;
                const badgeVariant =
                  idx === 0
                    ? 'warning'
                    : idx === 1
                      ? 'indigo'
                      : 'sky';
                return (
                  <li
                    key={item.id}
                    className="rounded-xl border border-fc-border bg-fc-canvas/60 px-3.5 py-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Badge variant={badgeVariant}>#{idx + 1}</Badge>
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white border border-fc-border text-fc-primary">
                          {isPlatformScope ? (
                            <Building2 className="h-4 w-4" />
                          ) : (
                            <GraduationCap className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {item.secondaryLabel}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="inline-flex items-center gap-1 font-display text-sm font-bold text-fc-primary">
                          <Award className="h-3.5 w-3.5" />
                          {item.score !== null ? scoreVal.toFixed(1) : 'N/A'}
                        </span>
                        <p className="text-[10px] text-slate-400">CPI Score</p>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-fc-primary transition-all"
                        style={{
                          width: `${Math.min(100, Math.max(0, scoreVal))}%`,
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </section>
    </AppShell>
  );
}

export default AdminDashboardPage;
