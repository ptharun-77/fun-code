import {
  type Assignment,
  type Contest,
  type Membership,
  type Submission,
  Verdict,
} from '@fun-code/contracts';
import {
  Badge,
  type BadgeVariant,
  Button,
  Card,
  EmptyState,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@fun-code/ui';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  Code2,
  RefreshCw,
  Sparkles,
  Terminal,
  Trophy,
} from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { StudentDashboardData } from './types';

export interface StudentDashboardSectionsProps {
  data: StudentDashboardData;
  primaryMembership: Membership | null;
}

function verdictVariant(verdict?: Verdict): BadgeVariant {
  if (verdict === Verdict.ACCEPTED) {
    return 'success';
  }
  if (
    verdict === Verdict.WRONG_ANSWER ||
    verdict === Verdict.RUNTIME_ERROR ||
    verdict === Verdict.COMPILE_ERROR
  ) {
    return 'danger';
  }
  if (verdict) {
    return 'warning';
  }
  return 'indigo';
}

function formatDateLabel(iso?: string): string {
  if (!iso) {
    return 'Schedule pending';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Schedule pending';
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function AssignmentsPanel({
  assignments,
  isLoading,
}: {
  assignments: readonly Assignment[];
  isLoading: boolean;
}): ReactElement {
  if (isLoading) {
    return (
      <div className="space-y-3" aria-label="Loading assignments">
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
    );
  }

  if (assignments.length === 0) {
    return (
      <EmptyState
        icon={<BookOpen aria-hidden="true" className="h-5 w-5" />}
        title="No active assignments yet"
        description="Assigned coursework and lab modules from your institution cohort will appear here."
        action={
          <Link to="/assignments">
            <Button variant="secondary" size="sm">
              Browse Assignments
            </Button>
          </Link>
        }
      />
    );
  }

  return (
    <ul className="divide-y divide-fc-border">
      {assignments.slice(0, 5).map((item) => (
        <li
          key={item.id}
          className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="truncate font-display text-sm font-bold text-fc-ink">
              {item.title}
            </p>
            <p className="text-xs text-fc-ink-muted">
              Due {formatDateLabel(item.dueAt)} · {item.problemIds.length}{' '}
              {item.problemIds.length === 1 ? 'problem' : 'problems'}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <Badge variant="indigo">{item.status}</Badge>
            <Link to="/assignments">
              <Button
                variant="ghost"
                size="sm"
                rightIcon={<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />}
              >
                Open
              </Button>
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

function SubmissionsPanel({
  submissions,
  isLoading,
}: {
  submissions: readonly Submission[];
  isLoading: boolean;
}): ReactElement {
  if (isLoading) {
    return (
      <div className="space-y-3" aria-label="Loading submissions">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-14 w-full rounded-xl" />
      </div>
    );
  }

  if (submissions.length === 0) {
    return (
      <EmptyState
        icon={<Terminal aria-hidden="true" className="h-5 w-5" />}
        title="No submissions recorded yet"
        description="Run your first solution in the coding workspace to see real-time verdicts, runtime, and memory metrics."
        action={
          <Link to="/problems">
            <Button size="sm">Solve a Problem</Button>
          </Link>
        }
      />
    );
  }

  return (
    <ul className="divide-y divide-fc-border">
      {submissions.slice(0, 5).map((sub) => (
        <li
          key={sub.id}
          className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="truncate font-mono text-xs font-semibold text-fc-ink">
              Problem #{sub.problemId}
            </p>
            <p className="text-xs text-fc-ink-muted">
              {sub.languageId}
              {sub.executionTimeMs !== undefined
                ? ` · ${sub.executionTimeMs} ms`
                : ''}
            </p>
          </div>
          <Badge variant={verdictVariant(sub.verdict)}>
            {sub.verdict ?? sub.status}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function ContestsPanel({
  contests,
  isLoading,
}: {
  contests: readonly Contest[];
  isLoading: boolean;
}): ReactElement {
  if (isLoading) {
    return (
      <div className="space-y-3" aria-label="Loading contests">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-14 w-full rounded-xl" />
      </div>
    );
  }

  if (contests.length === 0) {
    return (
      <EmptyState
        icon={<Trophy aria-hidden="true" className="h-5 w-5" />}
        title="No upcoming contests scheduled"
        description="Timed campus assessments and rated coding contests will appear here once published."
        action={
          <Link to="/contests">
            <Button variant="secondary" size="sm">
              View Contests
            </Button>
          </Link>
        }
      />
    );
  }

  return (
    <ul className="divide-y divide-fc-border">
      {contests.slice(0, 5).map((contest) => (
        <li
          key={contest.id}
          className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="truncate font-display text-sm font-bold text-fc-ink">
              {contest.title}
            </p>
            <p className="inline-flex items-center gap-1 text-xs text-fc-ink-muted">
              <Calendar aria-hidden="true" className="h-3.5 w-3.5" />
              Starts {formatDateLabel(contest.startsAt)}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <Badge variant="warning">{contest.status}</Badge>
            <Link to="/contests">
              <Button variant="ghost" size="sm">
                Details
              </Button>
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StudentDashboardSections({
  data,
  primaryMembership,
}: StudentDashboardSectionsProps): ReactElement {
  const [activeTab, setActiveTab] = useState('assignments');

  const assignments = useMemo(
    () => data.assignments ?? [],
    [data.assignments],
  );
  const submissions = useMemo(
    () => data.submissions ?? [],
    [data.submissions],
  );
  const contests = useMemo(() => data.contests ?? [], [data.contests]);
  const certificates = useMemo(
    () => data.certificates ?? [],
    [data.certificates],
  );
  const skills = useMemo(() => data.skills ?? [], [data.skills]);
  const isLoading = Boolean(data.isLoading);

  return (
    <div className="space-y-6">
      {data.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-fc-danger"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle aria-hidden="true" className="h-5 w-5 shrink-0" />
            <span>{data.error}</span>
          </div>
          {data.onRetry ? (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
              onClick={data.onRetry}
            >
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Real Workspace Snapshot Strip */}
      <section
        aria-label="Workspace overview"
        className="grid gap-4 sm:grid-cols-3"
      >
        <div className="rounded-2xl border border-fc-border bg-fc-card px-5 py-4 shadow-fc-card">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted">
            Cohort &amp; Role
          </p>
          <p className="mt-1.5 font-display text-lg font-bold text-fc-ink">
            {primaryMembership ? primaryMembership.role : 'Student Account'}
          </p>
          <p className="mt-0.5 truncate text-xs text-fc-ink-secondary">
            {primaryMembership
              ? `Institution: ${primaryMembership.tenantId}`
              : 'Waiting for cohort assignment'}
          </p>
        </div>

        <div className="rounded-2xl border border-fc-border bg-fc-card px-5 py-4 shadow-fc-card">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted">
            Active Coursework
          </p>
          <p className="mt-1.5 font-display text-lg font-bold text-fc-ink">
            {isLoading ? 'Loading…' : `${assignments.length} Assignments`}
          </p>
          <p className="mt-0.5 text-xs text-fc-ink-secondary">
            {isLoading
              ? 'Syncing schedule'
              : `${contests.length} upcoming ${contests.length === 1 ? 'contest' : 'contests'}`}
          </p>
        </div>

        <div className="rounded-2xl border border-fc-border bg-fc-card px-5 py-4 shadow-fc-card">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted">
            Verified Credentials
          </p>
          <p className="mt-1.5 font-display text-lg font-bold text-fc-ink">
            {isLoading ? 'Loading…' : `${certificates.length} Certificates`}
          </p>
          <p className="mt-0.5 text-xs text-fc-ink-secondary">
            {isLoading
              ? 'Checking records'
              : `${submissions.length} recorded ${submissions.length === 1 ? 'submission' : 'submissions'}`}
          </p>
        </div>
      </section>

      {/* Main Interactive Learning Activity Tabs */}
      <Card className="p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-fc-ink">
              Learning Activity
            </h2>
            <p className="text-xs text-fc-ink-secondary">
              Track assigned labs, recent judge verdicts, and upcoming contests.
            </p>
          </div>
          <Link to="/problems">
            <Button
              variant="ghost"
              size="sm"
              rightIcon={<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />}
            >
              Problem Workspace
            </Button>
          </Link>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList aria-label="Learning activity sections">
            <TabsTrigger value="assignments">
              Assignments ({assignments.length})
            </TabsTrigger>
            <TabsTrigger value="submissions">
              Recent Submissions ({submissions.length})
            </TabsTrigger>
            <TabsTrigger value="contests">
              Upcoming Contests ({contests.length})
            </TabsTrigger>
          </TabsList>
          <TabsContent value="assignments">
            <AssignmentsPanel assignments={assignments} isLoading={isLoading} />
          </TabsContent>
          <TabsContent value="submissions">
            <SubmissionsPanel submissions={submissions} isLoading={isLoading} />
          </TabsContent>
          <TabsContent value="contests">
            <ContestsPanel contests={contests} isLoading={isLoading} />
          </TabsContent>
        </Tabs>
      </Card>

      {/* Asymmetric Lower Composition: Quick Workspace & Skills + Ornate AI & Certificates */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="flex flex-col justify-between gap-5 p-5 sm:p-6 lg:col-span-7">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-fc-ink">
                Skills &amp; Quick Navigation
              </h2>
              <Badge variant="indigo">SRS Workspace</Badge>
            </div>

            {skills.length > 0 ? (
              <ul aria-label="Skill focus tags" className="flex flex-wrap gap-2">
                {skills.map((skill) => (
                  <li
                    key={skill}
                    className="rounded-lg border border-fc-border bg-fc-canvas px-3 py-1 font-mono text-xs font-medium text-fc-ink"
                  >
                    {skill}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-fc-ink-secondary">
                Your verified topic skills will populate here as you complete
                problems and coursework.
              </p>
            )}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <Link
              to="/problems"
              className="group flex items-center justify-between rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 transition-colors hover:border-fc-primary/40 hover:bg-fc-primary-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-fc-ink">
                <Code2 aria-hidden="true" className="h-4 w-4 text-fc-primary" />
                Practice Problems
              </span>
              <ArrowRight
                aria-hidden="true"
                className="h-4 w-4 text-fc-ink-muted transition-transform group-hover:translate-x-0.5"
              />
            </Link>

            <Link
              to="/assignments"
              className="group flex items-center justify-between rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 transition-colors hover:border-fc-primary/40 hover:bg-fc-primary-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-fc-ink">
                <BookOpen aria-hidden="true" className="h-4 w-4 text-fc-primary" />
                Course Assignments
              </span>
              <ArrowRight
                aria-hidden="true"
                className="h-4 w-4 text-fc-ink-muted transition-transform group-hover:translate-x-0.5"
              />
            </Link>

            <Link
              to="/contests"
              className="group flex items-center justify-between rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 transition-colors hover:border-fc-primary/40 hover:bg-fc-primary-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-fc-ink">
                <Trophy aria-hidden="true" className="h-4 w-4 text-fc-primary" />
                Rated Contests
              </span>
              <ArrowRight
                aria-hidden="true"
                className="h-4 w-4 text-fc-ink-muted transition-transform group-hover:translate-x-0.5"
              />
            </Link>

            <Link
              to="/certificates"
              className="group flex items-center justify-between rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 transition-colors hover:border-fc-primary/40 hover:bg-fc-primary-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-fc-ink">
                <Award aria-hidden="true" className="h-4 w-4 text-fc-primary" />
                Certificates
              </span>
              <ArrowRight
                aria-hidden="true"
                className="h-4 w-4 text-fc-ink-muted transition-transform group-hover:translate-x-0.5"
              />
            </Link>
          </div>
        </Card>

        {/* Ornate AI Mentor & Achievements Spotlight */}
        <section
          aria-labelledby="ai-mentor-spotlight-title"
          className="relative flex flex-col justify-between gap-5 rounded-2xl border-2 border-[#6B4FD1]/70 bg-[#140E2C] p-6 text-white shadow-[0_24px_60px_-24px_rgba(109,40,217,0.45)] lg:col-span-5"
        >
          <span
            aria-hidden="true"
            className="absolute -left-1.5 -top-1.5 h-3 w-3 rotate-45 bg-fuchsia-400"
          />
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 h-3 w-3 rotate-45 bg-fuchsia-400"
          />
          <span
            aria-hidden="true"
            className="absolute -bottom-1.5 -left-1.5 h-3 w-3 rotate-45 bg-fuchsia-400"
          />
          <span
            aria-hidden="true"
            className="absolute -bottom-1.5 -right-1.5 h-3 w-3 rotate-45 bg-fuchsia-400"
          />

          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-widest text-fuchsia-300">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
              Socratic AI Mentor
            </span>
            <h2
              id="ai-mentor-spotlight-title"
              className="font-display text-xl font-bold text-white"
            >
              Guided hints when you get stuck
            </h2>
            <p className="text-sm leading-relaxed text-violet-100/80">
              Ask for complexity feedback, test-case edge hints, or debugging
              nudges without revealing full solutions.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-4">
            <Link to="/ai-mentor">
              <Button
                size="sm"
                className="bg-violet-600 text-white hover:bg-violet-500"
                rightIcon={<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />}
              >
                Ask AI Mentor
              </Button>
            </Link>
            <Link
              to="/certificates"
              className="text-xs font-semibold text-violet-200 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 rounded"
            >
              View {certificates.length} certificates &rarr;
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
