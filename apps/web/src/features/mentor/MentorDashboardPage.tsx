import {
  DifficultyLevel,
  type MentorInterventionRecord,
  type MentorOverviewResponse,
  type MentorStudentOverviewItem,
  Role,
  type SkillConfidenceLabel,
  type StudentHealthState,
} from '@fun-code/contracts';
import { type BadgeVariant, Badge, Button, Card } from '@fun-code/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Flame,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { type FormEvent, type ReactElement, useMemo, useState } from 'react';
import { AppShell, TenantScopeSelect } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  getActiveMemberships,
  resolveActiveTenantIdForRoles,
} from '../../lib/apiClient';
import {
  fetchMentorOverview,
  fetchStudent360,
  fetchStudentInterventions,
  type Student360Response,
  submitRecommendationOverride,
} from './mentorApi';

const MENTOR_ALLOWED_ROLES = [
  Role.MENTOR,
  Role.COLLEGE_ADMIN,
  Role.COLLEGE_COORDINATOR,
] as const;

function buildInterventionIdempotencyKey(params: {
  tenantId: string;
  studentId: string;
  skillId: string;
  action: 'PIN' | 'OVERRIDE';
  practiceSetTitle: string;
  guidanceNote: string;
  targetMastery: number;
  sessionNonce: string;
}): string {
  const payload = JSON.stringify(params);
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `int-${params.tenantId}-${params.studentId}-${params.skillId}-${hash.toString(16).padStart(8, '0')}`;
}

function healthBadgeMeta(state: StudentHealthState): {
  variant: BadgeVariant;
  label: string;
} {
  if (state === 'HEALTHY') {
    return { variant: 'success', label: 'Healthy' };
  }
  if (state === 'ATTENTION') {
    return { variant: 'warning', label: 'Needs Attention' };
  }
  return { variant: 'danger', label: 'Critical' };
}

function confidenceBadgeVariant(label: SkillConfidenceLabel): BadgeVariant {
  if (label === 'HIGH') {
    return 'success';
  }
  if (label === 'MEDIUM') {
    return 'sky';
  }
  return 'warning';
}

function heatmapCellClass(score: number): string {
  if (score >= 70) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (score >= 45) {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  return 'bg-red-50 text-red-700 border-red-200';
}

export function MentorDashboardPage(): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const activeMentorMemberships = useMemo(
    () =>
      getActiveMemberships(user, memberships).filter((m) =>
        (MENTOR_ALLOWED_ROLES as readonly Role[]).includes(m.role),
      ),
    [memberships, user],
  );

  const defaultTenantId = resolveActiveTenantIdForRoles(
    user,
    memberships,
    MENTOR_ALLOWED_ROLES,
  );
  const [selectedTenantId, setSelectedTenantId] = useState<string>(
    defaultTenantId ?? '',
  );

  const tenantId = useMemo(() => {
    const candidate = selectedTenantId.trim() || defaultTenantId || '';
    if (!candidate) {
      return '';
    }
    return activeMentorMemberships.some((m) => m.tenantId === candidate)
      ? candidate
      : '';
  }, [activeMentorMemberships, defaultTenantId, selectedTenantId]);

  const [healthFilter, setHealthFilter] = useState<'ALL' | StudentHealthState>(
    'ALL',
  );
  const [search, setSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(
    null,
  );

  // Intervention modal state
  const [interventionOpen, setInterventionOpen] = useState(false);
  const [interventionNonce, setInterventionNonce] = useState('');
  const [targetSkillId, setTargetSkillId] = useState('');
  const [actionType, setActionType] = useState<'PIN' | 'OVERRIDE'>('PIN');
  const [practiceSetTitle, setPracticeSetTitle] = useState('');
  const [guidanceNote, setGuidanceNote] = useState('');
  const [targetMastery, setTargetMastery] = useState(75);
  const [submittingIntervention, setSubmittingIntervention] = useState(false);

  const overviewQuery = useQuery<MentorOverviewResponse>({
    queryKey: ['mentor-overview', tenantId],
    queryFn: () => fetchMentorOverview(tenantId, firebaseUser),
    enabled: Boolean(firebaseUser) && Boolean(tenantId),
    retry: false,
  });

  const effectiveOverview: MentorOverviewResponse | null =
    overviewQuery.data ?? null;

  const student360Query = useQuery<Student360Response>({
    queryKey: ['student-360', tenantId, selectedStudentId],
    queryFn: () =>
      fetchStudent360(tenantId, selectedStudentId ?? '', firebaseUser),
    enabled:
      Boolean(tenantId) && Boolean(selectedStudentId) && Boolean(firebaseUser),
    retry: false,
  });

  const interventionsQuery = useQuery<MentorInterventionRecord[]>({
    queryKey: ['student-interventions', tenantId, selectedStudentId],
    queryFn: () =>
      fetchStudentInterventions(tenantId, selectedStudentId ?? '', firebaseUser),
    enabled:
      Boolean(tenantId) && Boolean(selectedStudentId) && Boolean(firebaseUser),
    retry: false,
  });

  const activeStudent360: Student360Response | null =
    selectedStudentId ? (student360Query.data ?? null) : null;

  const filteredStudents: MentorStudentOverviewItem[] = useMemo(() => {
    const list = effectiveOverview?.students ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((stu) => {
      if (healthFilter !== 'ALL' && stu.healthState !== healthFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        stu.studentId.toLowerCase().includes(q) ||
        (stu.displayName?.toLowerCase().includes(q) ?? false) ||
        (stu.batchId?.toLowerCase().includes(q) ?? false) ||
        stu.reasons.some((r) => r.toLowerCase().includes(q))
      );
    });
  }, [effectiveOverview, healthFilter, search]);

  const heatmapTopics = useMemo(() => {
    const topics = new Set<string>();
    for (const stu of effectiveOverview?.students ?? []) {
      for (const skillId of Object.keys(stu.skillMasteryMap ?? {})) {
        topics.add(skillId);
      }
    }
    if (activeStudent360) {
      for (const skill of activeStudent360.skills) {
        topics.add(skill.skillId);
      }
      for (const skillId of Object.keys(
        activeStudent360.snapshot.skillMasteryMap,
      )) {
        topics.add(skillId);
      }
    }
    return Array.from(topics).slice(0, 6);
  }, [activeStudent360, effectiveOverview]);

  const heatmapRows = useMemo(() => {
    const students = effectiveOverview?.students ?? [];
    return students.map((stu) => {
      const detailMap =
        stu.studentId === activeStudent360?.studentId
          ? activeStudent360.snapshot.skillMasteryMap
          : stu.skillMasteryMap;

      const scores: Record<string, number | null> = {};
      for (const topic of heatmapTopics) {
        const measured = detailMap?.[topic];
        scores[topic] = typeof measured === 'number' ? measured : null;
      }

      return {
        studentId: stu.studentId,
        label: stu.displayName ?? stu.studentId,
        batchId: stu.batchId ?? stu.departmentId ?? 'Cohort',
        scores,
      };
    });
  }, [activeStudent360, effectiveOverview, heatmapTopics]);

  const openStudent360 = (studentId: string): void => {
    setSelectedStudentId(studentId);
  };

  const openCreateIntervention = (): void => {
    const weakest = activeStudent360?.skills
      .slice()
      .sort((a, b) => a.masteryScore - b.masteryScore)[0];
    const fallbackSkill =
      weakest?.skillId ??
      Object.keys(activeStudent360?.snapshot.skillMasteryMap ?? {})[0] ??
      'dynamic-programming';
    setTargetSkillId(fallbackSkill);
    const baseline = weakest?.masteryScore ?? 0;
    setTargetMastery(Math.min(95, Math.max(65, Math.round(baseline + 25))));
    setPracticeSetTitle(`${fallbackSkill} Focused Mastery Practice`);
    setGuidanceNote('');
    setInterventionNonce(`${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    setInterventionOpen(true);
  };

  const handleSaveIntervention = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!selectedStudentId || !tenantId || !targetSkillId) {
      return;
    }
    setSubmittingIntervention(true);
    const trimmedTitle = practiceSetTitle.trim();
    const trimmedNote = guidanceNote.trim();
    const idemKey = buildInterventionIdempotencyKey({
      tenantId,
      studentId: selectedStudentId,
      skillId: targetSkillId,
      action: actionType,
      practiceSetTitle: trimmedTitle,
      guidanceNote: trimmedNote,
      targetMastery,
      sessionNonce: interventionNonce,
    });

    try {
      await submitRecommendationOverride(
        tenantId,
        selectedStudentId,
        targetSkillId,
        {
          action: actionType,
          targetSkillId,
          customTitle: trimmedTitle,
          practiceSetTitle: trimmedTitle,
          reason: trimmedNote,
          targetMastery,
        },
        idemKey,
        firebaseUser,
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['student-360', tenantId, selectedStudentId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['student-interventions', tenantId, selectedStudentId],
        }),
      ]);
      setInterventionOpen(false);
      toast({
        variant: 'success',
        title: 'Intervention Persisted',
        description: `Assigned "${trimmedTitle}" for ${targetSkillId}.`,
      });
    } catch (err: unknown) {
      toast({
        variant: 'error',
        title: 'Failed to Save Intervention',
        description:
          err instanceof Error ? err.message : 'Unable to persist override.',
      });
    } finally {
      setSubmittingIntervention(false);
    }
  };

  const studentInterventions = useMemo(
    () => interventionsQuery.data ?? [],
    [interventionsQuery.data],
  );

  return (
    <AppShell
      tenantId={tenantId || null}
      topNavTitle="Mentor Intervention Dashboard"
      topNavSubtitle="Monitor assigned students, inspect weak-topic heatmaps, and assign targeted Student 360 interventions"
      topNavActions={
        <TenantScopeSelect
          activeTenantId={tenantId}
          options={activeMentorMemberships.map((m) => ({
            id: m.tenantId,
            name: m.tenantId,
          }))}
          onChange={(next) => {
            setSelectedTenantId(next);
            setSelectedStudentId(null);
          }}
        />
      }
    >
      {!tenantId && (
        <Card role="alert" className="border-red-200 bg-red-50/80">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-fc-danger shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-red-900">
                Active tenant membership required
              </p>
              <p className="text-xs text-red-800">
                No active Mentor or College Coordinator membership was found for your account. Assigned student cohorts cannot be loaded without a verified active tenant.
              </p>
            </div>
          </div>
        </Card>
      )}

      {overviewQuery.error && tenantId && (
        <Card role="alert" className="border-red-200 bg-red-50/80">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-red-900">
                Failed to load Mentor Overview from API
              </p>
              <p className="text-xs text-red-800">
                {overviewQuery.error instanceof Error
                  ? overviewQuery.error.message
                  : 'Unable to fetch assigned students.'}
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void overviewQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        </Card>
      )}

      {/* Health State KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <Card className="flex items-center justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Healthy
            </p>
            <p className="mt-1 font-display text-3xl font-bold text-fc-success">
              {effectiveOverview?.summaryCounts.HEALTHY ?? 0}
            </p>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-fc-success">
            <CheckCircle2 className="h-5 w-5" />
          </span>
        </Card>

        <Card className="flex items-center justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Needs Attention
            </p>
            <p className="mt-1 font-display text-3xl font-bold text-amber-600">
              {effectiveOverview?.summaryCounts.ATTENTION ?? 0}
            </p>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <AlertTriangle className="h-5 w-5" />
          </span>
        </Card>

        <Card className="flex items-center justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Critical
            </p>
            <p className="mt-1 font-display text-3xl font-bold text-fc-danger">
              {effectiveOverview?.summaryCounts.CRITICAL ?? 0}
            </p>
          </div>
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-red-50 text-fc-danger">
            <AlertCircle className="h-5 w-5" />
          </span>
        </Card>
      </section>

      {/* Assigned Students Table */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Assigned Students
            </h2>
            <p className="text-xs text-slate-500">
              Click any student row to inspect scoped Student 360 mastery & recommendations
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
                placeholder="Search student or evidence..."
                className="rounded-xl border border-fc-border bg-white pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter students by health state"
              value={healthFilter}
              onChange={(e) => {
                setHealthFilter(e.target.value as 'ALL' | StudentHealthState);
              }}
              className="rounded-xl border border-fc-border bg-white px-3 py-2 text-xs text-slate-700"
            >
              <option value="ALL">All States</option>
              <option value="CRITICAL">Critical</option>
              <option value="ATTENTION">Needs Attention</option>
              <option value="HEALTHY">Healthy</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto border border-fc-border rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-fc-canvas text-slate-500 border-b border-fc-border">
              <tr>
                <th className="px-4 py-3 font-semibold">Student</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Growth</th>
                <th className="px-4 py-3 font-semibold">Confidence</th>
                <th className="px-4 py-3 font-semibold">Last Active</th>
                <th className="px-4 py-3 font-semibold">Evidence Reason</th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-fc-border">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-slate-400"
                  >
                    {overviewQuery.isLoading
                      ? 'Loading assigned students...'
                      : 'No assigned students match this filter.'}
                  </td>
                </tr>
              ) : (
                filteredStudents.map((stu) => {
                  const statusMeta = healthBadgeMeta(stu.healthState);
                  return (
                    <tr
                      key={stu.studentId}
                      onClick={() => {
                        openStudent360(stu.studentId);
                      }}
                      className="cursor-pointer hover:bg-fc-primary-soft/40 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">
                          {stu.displayName ?? stu.studentId}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {[stu.batchId, stu.sectionId]
                            .filter(Boolean)
                            .join(' · ') || stu.studentId}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={statusMeta.variant}>
                          {statusMeta.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-display font-bold text-slate-900">
                        {stu.growthScore.toFixed(1)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={confidenceBadgeVariant(stu.confidence)}>
                          {stu.confidence} ({stu.evidenceCount})
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {stu.lastActiveAt
                          ? new Date(stu.lastActiveAt).toLocaleDateString()
                          : 'No activity'}
                      </td>
                      <td className="px-4 py-3 text-slate-700 max-w-xs">
                        {stu.reasons[0] ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            openStudent360(stu.studentId);
                          }}
                        >
                          <span>Student 360</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Weak-Topic Heatmap Matrix */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Weak-Topic Heatmap Matrix
            </h2>
            <p className="text-xs text-slate-500">
              Cohort & Student mastery across core topics (click any row to drill into Student 360)
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <Badge variant="danger">&lt; 45% Critical</Badge>
            <Badge variant="warning">45–69% Developing</Badge>
            <Badge variant="success">70%+ Proficient</Badge>
          </div>
        </div>

        {heatmapTopics.length === 0 || heatmapRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-fc-border bg-fc-canvas p-6 text-center text-xs text-slate-500">
            No measured skill mastery scores materialized yet for this cohort.
          </div>
        ) : (
          <div className="overflow-x-auto border border-fc-border rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-fc-canvas text-slate-500 border-b border-fc-border">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Student / Batch</th>
                  {heatmapTopics.map((topic) => (
                    <th
                      key={topic}
                      className="px-3 py-2.5 font-semibold text-center whitespace-nowrap"
                    >
                      {topic}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-fc-border">
                {heatmapRows.map((row) => (
                  <tr
                    key={row.studentId}
                    onClick={() => {
                      openStudent360(row.studentId);
                    }}
                    className="cursor-pointer hover:bg-fc-canvas/60"
                  >
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-slate-900">{row.label}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {row.batchId}
                      </p>
                    </td>
                    {heatmapTopics.map((topic) => {
                      const val = row.scores[topic] ?? null;
                      return (
                        <td key={topic} className="px-2 py-2 text-center">
                          {val === null ? (
                            <span
                              title="Not measured"
                              className="inline-block min-w-14 rounded-lg border border-fc-border bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-400"
                            >
                              —
                            </span>
                          ) : (
                            <span
                              className={`inline-block min-w-14 rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold ${heatmapCellClass(val)}`}
                            >
                              {val}%
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Scoped Student 360 Slide-Over Drawer */}
      {selectedStudentId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Student 360 Slide-Over"
          className="fixed inset-0 z-40 flex justify-end bg-slate-900/40"
          onClick={() => {
            setSelectedStudentId(null);
          }}
        >
          <div
            className="h-full w-full max-w-xl bg-fc-card border-l border-fc-border shadow-xl overflow-y-auto p-6 space-y-6"
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <div className="flex items-start justify-between gap-3 border-b border-fc-border pb-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-fc-primary">
                  Scoped Student 360
                </p>
                <h2 className="font-display text-xl font-bold text-slate-900">
                  {activeStudent360?.snapshot.displayName ?? selectedStudentId}
                </h2>
                <p className="text-xs font-mono text-slate-500">
                  {selectedStudentId} ·{' '}
                  {activeStudent360?.snapshot.batchId ?? 'Assigned Cohort'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={openCreateIntervention}
                  disabled={!activeStudent360}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Create Intervention</span>
                </Button>
                <button
                  type="button"
                  aria-label="Close Student 360"
                  onClick={() => {
                    setSelectedStudentId(null);
                  }}
                  className="rounded-xl border border-fc-border p-2 text-slate-500 hover:bg-fc-canvas"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {student360Query.isLoading ? (
              <div className="rounded-xl border border-fc-border bg-fc-canvas p-8 text-center text-xs text-slate-500">
                Loading Student 360 snapshot...
              </div>
            ) : !activeStudent360 ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
                {student360Query.error instanceof Error
                  ? student360Query.error.message
                  : 'Unable to load Student 360 snapshot.'}
              </div>
            ) : (
              <>
                {/* Growth + Activity Summary */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-xl border border-fc-border bg-fc-canvas p-3.5">
                    <p className="text-[11px] text-slate-500">Growth Score</p>
                    <p className="font-display text-2xl font-bold text-fc-primary">
                      {activeStudent360.snapshot.growthScore.toFixed(1)}
                    </p>
                    <Badge
                      variant={
                        healthBadgeMeta(activeStudent360.snapshot.healthState)
                          .variant
                      }
                    >
                      {
                        healthBadgeMeta(activeStudent360.snapshot.healthState)
                          .label
                      }
                    </Badge>
                  </div>
                  <div className="rounded-xl border border-fc-border bg-fc-canvas p-3.5">
                    <p className="text-[11px] text-slate-500">Streak</p>
                    <p className="font-display text-2xl font-bold text-amber-600 inline-flex items-center gap-1">
                      <Flame className="h-5 w-5" />
                      {activeStudent360.snapshot.streakDays}d
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {activeStudent360.snapshot.acceptedSubmissions}/
                      {activeStudent360.snapshot.totalSubmissions} AC
                    </p>
                  </div>
                  <div className="rounded-xl border border-fc-border bg-fc-canvas p-3.5">
                    <p className="text-[11px] text-slate-500">Solved Mix</p>
                    <p className="mt-1 text-xs font-mono text-slate-800">
                      E:{activeStudent360.snapshot.solvedByDifficulty[DifficultyLevel.EASY]}{' '}
                      M:{activeStudent360.snapshot.solvedByDifficulty[DifficultyLevel.MEDIUM]}{' '}
                      H:{activeStudent360.snapshot.solvedByDifficulty[DifficultyLevel.HARD]}
                    </p>
                    <Badge variant={confidenceBadgeVariant(activeStudent360.snapshot.confidence)}>
                      {activeStudent360.snapshot.confidence}
                    </Badge>
                  </div>
                </div>

                {/* Skill Mastery Breakdown */}
                <div className="space-y-3">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Skill Mastery Snapshot
                  </h3>
                  <div className="space-y-2.5">
                    {activeStudent360.skills.map((skill) => (
                      <div
                        key={skill.skillId}
                        className="rounded-xl border border-fc-border bg-fc-canvas/60 p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900">
                            {skill.skillId}
                          </span>
                          <div className="flex items-center gap-2">
                            {skill.recentFailureCount > 0 && (
                              <Badge variant="danger">
                                {skill.recentFailureCount} recent failures
                              </Badge>
                            )}
                            <span className="font-mono font-bold text-fc-primary">
                              {skill.masteryScore.toFixed(0)}%
                            </span>
                          </div>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-fc-primary"
                            style={{
                              width: `${Math.min(100, Math.max(0, skill.masteryScore))}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Active Recommendations */}
                <div className="space-y-3">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Personalized Recommendations
                  </h3>
                  {activeStudent360.recommendations.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No active recommendations right now.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {activeStudent360.recommendations.map((rec) => (
                        <div
                          key={rec.id}
                          className="rounded-xl border border-fc-border bg-white p-3 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                              <Sparkles className="h-3.5 w-3.5 text-fc-primary" />
                              {rec.title}
                            </span>
                            <Badge variant="indigo">
                              {rec.status}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-600">{rec.reason}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Logged Interventions + Before / After Skill Mastery Tracker */}
                <div className="space-y-3">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Intervention Tracker (Before / After Mastery)
                  </h3>
                  {interventionsQuery.isLoading ? (
                    <div className="rounded-xl border border-fc-border bg-fc-canvas p-4 text-xs text-slate-500">
                      Loading persisted intervention history...
                    </div>
                  ) : interventionsQuery.isError ? (
                    <div
                      role="alert"
                      className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700"
                    >
                      {interventionsQuery.error instanceof Error
                        ? interventionsQuery.error.message
                        : 'Unable to load persisted interventions.'}
                    </div>
                  ) : studentInterventions.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-fc-border p-4 text-xs text-slate-500">
                      No interventions logged for this student yet. Click &ldquo;Create Intervention&rdquo; to assign a focused practice set.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {studentInterventions.map((log) => {
                        const liveAfter =
                          activeStudent360.skills.find(
                            (s) => s.skillId === log.skillId,
                          )?.masteryScore ?? log.afterMastery;
                        const delta = liveAfter - log.beforeMastery;
                        return (
                          <div
                            key={log.id}
                            className="rounded-xl border border-indigo-200 bg-fc-primary-soft/50 p-3.5 space-y-1.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                {log.practiceSetTitle}
                              </span>
                              <Badge variant="indigo">{log.skillId}</Badge>
                            </div>
                            <p className="text-slate-700">{log.guidanceNote}</p>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 font-mono text-[11px] text-slate-600">
                              <span>
                                Before: <strong>{log.beforeMastery.toFixed(0)}%</strong> →
                                After: <strong>{liveAfter.toFixed(0)}%</strong> (
                                {delta >= 0 ? `+${delta.toFixed(0)}` : delta.toFixed(0)}%)
                              </span>
                              <span>Goal: {log.targetMastery}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Create Intervention Modal */}
      {interventionOpen && selectedStudentId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create Intervention"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <Card className="w-full max-w-lg space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">
                Create Mentor Intervention
              </h3>
              <Badge variant="indigo">{selectedStudentId}</Badge>
            </div>

            <form
              onSubmit={(e) => {
                void handleSaveIntervention(e);
              }}
              className="space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Focus Skill Topic
                  </label>
                  <select
                    aria-label="Focus Skill Topic"
                    value={targetSkillId}
                    onChange={(e) => {
                      setTargetSkillId(e.target.value);
                    }}
                    className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                  >
                    {(activeStudent360?.skills ?? []).map((s) => (
                      <option key={s.skillId} value={s.skillId}>
                        {s.skillId} ({s.masteryScore.toFixed(0)}%)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Intervention Action
                  </label>
                  <select
                    aria-label="Intervention Action"
                    value={actionType}
                    onChange={(e) => {
                      setActionType(e.target.value as 'PIN' | 'OVERRIDE');
                    }}
                    className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                  >
                    <option value="PIN">PIN Focused Practice</option>
                    <option value="OVERRIDE">OVERRIDE Topic Track</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Focused Practice Set Title
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={practiceSetTitle}
                  onChange={(e) => {
                    setPracticeSetTitle(e.target.value);
                  }}
                  className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Mentor Guidance Note (min 3 characters)
                </label>
                <textarea
                  required
                  minLength={3}
                  rows={3}
                  value={guidanceNote}
                  onChange={(e) => {
                    setGuidanceNote(e.target.value);
                  }}
                  placeholder="Review recursive state definition before attempting tabulation..."
                  className="mt-1 w-full rounded-xl border border-fc-border px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
                />
              </div>

              <div className="rounded-xl border border-fc-border bg-fc-canvas p-3 flex items-center justify-between text-xs">
                <span>
                  Before Mastery:{' '}
                  <strong>
                    {(
                      activeStudent360?.skills.find(
                        (s) => s.skillId === targetSkillId,
                      )?.masteryScore ?? 0
                    ).toFixed(0)}
                    %
                  </strong>
                </span>
                <label className="inline-flex items-center gap-2">
                  <span>Target After Goal (%):</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={targetMastery}
                    onChange={(e) => {
                      setTargetMastery(Number(e.target.value));
                    }}
                    className="w-16 rounded-lg border border-fc-border bg-white px-2 py-1 font-mono text-xs"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setInterventionOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={submittingIntervention || guidanceNote.trim().length < 3}
                >
                  {submittingIntervention ? 'Assigning...' : 'Assign Intervention'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </AppShell>
  );
}

export default MentorDashboardPage;
