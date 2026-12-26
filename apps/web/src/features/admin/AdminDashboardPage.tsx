import type {
  PlatformAnalyticsOverviewSnapshot,
  Tenant,
  TenantAnalyticsOverviewSnapshot,
} from '@fun-code/contracts';
import { Badge, Button, Card } from '@fun-code/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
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
import { AppShell } from '../../components/AppShell';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { isGlobalAdminRole, resolveActiveTenantId } from '../../lib/apiClient';
import { downloadCsvFile } from '../../lib/csv';
import {
  buildTrendSeries,
  exportTenantOverviewCsv,
  fetchPlatformOverview,
  fetchTenantOverview,
  listTenants,
  SAMPLE_PLATFORM_OVERVIEW,
} from './adminApi';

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

  const defaultTenantId = resolveActiveTenantId(user, memberships);
  const [selectedScope, setSelectedScope] = useState<string>(
    globalAdmin ? '__platform__' : (defaultTenantId ?? ''),
  );
  const [sampleMode, setSampleMode] = useState(false);

  const tenantsQuery = useQuery({
    queryKey: ['admin-tenants-list'],
    queryFn: () => listTenants({ limit: 50 }, firebaseUser),
    enabled: Boolean(firebaseUser) && !sampleMode,
    retry: false,
  });

  const isPlatformScope = globalAdmin && selectedScope === '__platform__';
  const activeTenantId = isPlatformScope
    ? null
    : selectedScope || defaultTenantId;

  const platformQuery = useQuery<PlatformAnalyticsOverviewSnapshot>({
    queryKey: ['analytics-platform-overview'],
    queryFn: () => fetchPlatformOverview(firebaseUser),
    enabled: isPlatformScope && Boolean(firebaseUser) && !sampleMode,
    retry: false,
  });

  const tenantQuery = useQuery<TenantAnalyticsOverviewSnapshot>({
    queryKey: ['analytics-tenant-overview', activeTenantId],
    queryFn: () =>
      fetchTenantOverview(activeTenantId ?? '', firebaseUser),
    enabled:
      !isPlatformScope &&
      Boolean(activeTenantId) &&
      Boolean(firebaseUser) &&
      !sampleMode,
    retry: false,
  });

  const activeError = isPlatformScope ? platformQuery.error : tenantQuery.error;
  const activeLoading = isPlatformScope
    ? platformQuery.isLoading
    : tenantQuery.isLoading;

  const effectivePlatform: PlatformAnalyticsOverviewSnapshot | null = sampleMode
    ? SAMPLE_PLATFORM_OVERVIEW
    : (platformQuery.data ?? null);
  const effectiveTenant: TenantAnalyticsOverviewSnapshot | null =
    tenantQuery.data ?? null;

  const kpis = useMemo(() => {
    if (isPlatformScope || sampleMode) {
      const p = effectivePlatform;
      const totalStudents = p?.globalKpis.totalStudents ?? 0;
      const activeStudents = p?.globalKpis.activeStudents ?? 0;
      const activePct =
        totalStudents > 0
          ? Math.round((activeStudents / totalStudents) * 1000) / 10
          : 0;
      return {
        totalStudents,
        activeStudents,
        activePct,
        thirdCount: p?.globalKpis.totalTenants ?? 0,
        thirdLabel: 'Colleges',
        thirdDetail: `${p?.globalKpis.activeTenants ?? 0} active tenants`,
        submissions: p?.globalKpis.totalSubmissionsProcessed ?? 0,
        passRate: p?.globalKpis.avgPassRate ?? 0,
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
  }, [effectivePlatform, effectiveTenant, isPlatformScope, sampleMode]);

  const chartData = useMemo(
    () =>
      buildTrendSeries(
        kpis.totalStudents,
        kpis.activeStudents,
        kpis.submissions,
      ),
    [kpis.activeStudents, kpis.submissions, kpis.totalStudents],
  );

  const rankedItems: RankedInstitutionItem[] = useMemo(() => {
    if (isPlatformScope || sampleMode) {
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

    const batchEntries = Object.entries(effectiveTenant.batchHeatmaps);
    return batchEntries
      .map(([batchId, skillMap]) => {
        const cells = Object.values(skillMap);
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
  }, [effectivePlatform, effectiveTenant, isPlatformScope, sampleMode]);

  const scopeOptions: Array<{ id: string; name: string }> = useMemo(() => {
    const options: Array<{ id: string; name: string }> = [];
    if (globalAdmin) {
      options.push({ id: '__platform__', name: 'All Colleges (Platform)' });
    }
    const fetchedTenants: Tenant[] = tenantsQuery.data?.items ?? [];
    for (const t of fetchedTenants) {
      options.push({ id: t.id, name: t.name });
    }
    if (options.length === 0 && defaultTenantId) {
      options.push({ id: defaultTenantId, name: defaultTenantId });
    }
    return options;
  }, [defaultTenantId, globalAdmin, tenantsQuery.data]);

  const handleExportCsv = async (): Promise<void> => {
    const targetTenant = activeTenantId ?? defaultTenantId;
    if (!targetTenant) {
      toast({
        variant: 'warning',
        title: 'Select a tenant',
        description: 'Choose a specific college tenant to export its CSV report.',
      });
      return;
    }
    try {
      const csv = await exportTenantOverviewCsv(targetTenant, firebaseUser);
      downloadCsvFile(`tenant-${targetTenant}-analytics.csv`, csv);
      toast({
        variant: 'success',
        title: 'CSV Exported',
        description: `Downloaded analytics snapshot for ${targetTenant}.`,
      });
    } catch (err: unknown) {
      toast({
        variant: 'error',
        title: 'Export Failed',
        description:
          err instanceof Error ? err.message : 'Unable to export tenant CSV.',
      });
    }
  };

  return (
    <AppShell
      title={
        isPlatformScope
          ? 'Platform Analytics Dashboard'
          : 'College Analytics Dashboard'
      }
      subtitle="Materialized KPI snapshots, 30-day active trends, and normalized Performance Index"
      activeTenantId={selectedScope}
      onTenantChange={(next) => {
        setSampleMode(false);
        setSelectedScope(next);
      }}
      availableTenants={scopeOptions}
      headerActions={
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSampleMode(false);
              if (isPlatformScope) {
                void platformQuery.refetch();
              } else {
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
      {activeError && !sampleMode && (
        <Card className="border-amber-200 bg-amber-50/70">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-amber-900">
                Unable to reach live analytics API
              </p>
              <p className="text-xs text-amber-800">
                {activeError instanceof Error
                  ? activeError.message
                  : 'Verify the API server is running or inspect with sample telemetry.'}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setSampleMode(true);
              }}
            >
              Load Sample Preview
            </Button>
          </div>
        </Card>
      )}

      {sampleMode && (
        <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-fc-primary-soft px-4 py-2 text-xs text-fc-primary">
          <span>
            Preview Mode: Showing sample Platform Analytics telemetry (API offline).
          </span>
          <button
            type="button"
            onClick={() => {
              setSampleMode(false);
            }}
            className="font-semibold underline"
          >
            Switch back to Live API
          </button>
        </div>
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
              {activeLoading && !sampleMode ? '—' : formatCount(kpis.totalStudents)}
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
              {activeLoading && !sampleMode ? '—' : formatCount(kpis.activeStudents)}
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
              {activeLoading && !sampleMode ? '—' : formatCount(kpis.thirdCount)}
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
              {activeLoading && !sampleMode ? '—' : formatCount(kpis.submissions)}
            </p>
            <Badge variant="warning">{kpis.passRate}% pass rate</Badge>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Code2 className="h-5 w-5" />
          </span>
        </Card>
      </section>

      {/* Bottom Split: Dual-Line Chart (Left) & Top Ranked Card (Right) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {isPlatformScope
                  ? 'Platform Analytics'
                  : 'Tenant Activity Analytics'}
              </h2>
              <p className="text-xs text-slate-500">
                Students vs Submissions trajectory
              </p>
            </div>
            <Badge variant="indigo">Last 6 Intervals</Badge>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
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
                  dataKey="students"
                  name="Students"
                  stroke="#6C5CE7"
                  strokeWidth={3}
                  dot={{ r: 4, fill: '#6C5CE7' }}
                  activeDot={{ r: 6 }}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="submissions"
                  name="Submissions"
                  stroke="#38BDF8"
                  strokeWidth={3}
                  dot={{ r: 4, fill: '#38BDF8' }}
                  activeDot={{ r: 6 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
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
