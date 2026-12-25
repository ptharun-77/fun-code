import {
  AccountStatus,
  DifficultyLevel,
  type Submission,
  Verdict,
} from '@fun-code/contracts';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Skeleton,
  ZazuCompanion,
} from '@fun-code/ui';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Code2,
  ExternalLink,
  Flame,
  Globe,
  GraduationCap,
  Link2,
  RefreshCw,
  Settings,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { type ReactElement, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { ActivityHeatmap } from './ActivityHeatmap';
import { fetchStudentSubmissions } from './profileApi';
import type {
  PlacementReadinessCategory,
  Student360Data,
} from './types';

export interface ProfilePageProps {
  data?: Student360Data;
}

const DEFAULT_PLACEMENT_CATEGORIES: readonly PlacementReadinessCategory[] = [
  { id: 'dsa', label: 'DSA coverage' },
  { id: 'core_cs', label: 'Core CS knowledge' },
  { id: 'languages', label: 'Programming-language proficiency' },
  { id: 'assessments', label: 'Timed assessments' },
  { id: 'projects', label: 'Projects' },
  { id: 'interviews', label: 'Interview practice' },
  { id: 'communication', label: 'Communication' },
];

const ZAZU_ENCOURAGEMENTS = {
  activeStreak: "Look how far you've come. Keep shining!",
  hasSubmissions: 'Every problem you solve makes you stronger!',
  freshStart: 'Small steps today, big achievements tomorrow!',
} as const;

function formatDate(iso?: string): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function ProfileContent({ data = {} }: ProfilePageProps): ReactElement {
  const { firebaseUser, user, memberships, loading, error, refreshProfile } =
    useAuth();

  const [fetchedSubmissions, setFetchedSubmissions] = useState<Submission[]>(
    [],
  );
  const [submissionsLoading, setSubmissionsLoading] = useState(false);

  const primaryMembership = useMemo(
    () =>
      memberships.find((m) => m.status === AccountStatus.ACTIVE) ??
      memberships[0] ??
      null,
    [memberships],
  );
  const tenantId = primaryMembership?.tenantId ?? '';

  // Load real submissions when no override list is supplied
  useEffect(() => {
    if (data.submissions !== undefined || !firebaseUser || !tenantId) {
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;

    const load = async (): Promise<void> => {
      setSubmissionsLoading(true);
      try {
        const token = await firebaseUser.getIdToken();
        const items = await fetchStudentSubmissions(
          token,
          tenantId,
          controller.signal,
        );
        if (!cancelled) {
          setFetchedSubmissions(items);
        }
      } catch {
        // Keep empty list silently if submissions API is unreachable
      } finally {
        if (!cancelled) {
          setSubmissionsLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [data.submissions, firebaseUser, tenantId]);

  const submissions = data.submissions ?? fetchedSubmissions;
  const studentProfile = data.studentProfile ?? null;
  const skillSnapshot = data.skillSnapshot ?? null;
  const certificates = data.certificates ?? [];
  const badges = data.badges ?? [];
  const growthEvents = data.growthEvents ?? [];
  const activityEvents = data.activityEvents ?? [];

  const acceptedCount = useMemo(
    () => submissions.filter((s) => s.verdict === Verdict.ACCEPTED).length,
    [submissions],
  );

  const acceptanceRate = useMemo(() => {
    if (submissions.length === 0) {
      return null;
    }
    return Math.round((acceptedCount / submissions.length) * 100);
  }, [acceptedCount, submissions.length]);

  const placementCategories = useMemo(() => {
    const map = new Map(
      (data.placementCategories ?? []).map((cat) => [cat.id, cat]),
    );
    return DEFAULT_PLACEMENT_CATEGORIES.map((def) => map.get(def.id) ?? def);
  }, [data.placementCategories]);

  const zazuMood = useMemo(() => {
    if ((studentProfile?.streakDays ?? 0) > 0) {
      return 'returning' as const;
    }
    if (submissions.length > 0) {
      return 'encouragement' as const;
    }
    return 'welcome' as const;
  }, [studentProfile?.streakDays, submissions.length]);

  const zazuMessage = useMemo(() => {
    if ((studentProfile?.streakDays ?? 0) > 0) {
      return ZAZU_ENCOURAGEMENTS.activeStreak;
    }
    if (submissions.length > 0) {
      return ZAZU_ENCOURAGEMENTS.hasSubmissions;
    }
    return ZAZU_ENCOURAGEMENTS.freshStart;
  }, [studentProfile?.streakDays, submissions.length]);

  if (loading || data.isLoading) {
    return (
      <div className="space-y-6" aria-label="Loading student profile">
        <Skeleton className="h-44 w-full rounded-2xl" />
        <div className="grid gap-6 lg:grid-cols-12">
          <Skeleton className="h-80 w-full rounded-2xl lg:col-span-5" />
          <Skeleton className="h-80 w-full rounded-2xl lg:col-span-7" />
        </div>
      </div>
    );
  }

  if ((error && user === null) || data.error) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-fc-danger"
      >
        <div className="flex items-start gap-3">
          <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="space-y-1">
            <p className="font-semibold">Unable to load Student 360 profile</p>
            <p className="text-xs">{data.error ?? error?.message}</p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<RefreshCw aria-hidden="true" className="h-4 w-4" />}
          onClick={() => {
            if (data.onRetry) {
              data.onRetry();
            } else {
              void refreshProfile();
            }
          }}
        >
          Retry
        </Button>
      </div>
    );
  }

  const displayName = user?.displayName.trim() || 'Student';
  const department =
    studentProfile?.department ?? primaryMembership?.department;
  const solvedDisplay =
    data.problemsSolved !== undefined && data.problemsSolved !== null
      ? String(data.problemsSolved)
      : submissions.length > 0
        ? String(acceptedCount)
        : '—';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Student 360 Profile"
        description="Your academic identity, coding activity, skill evidence, and verified credentials."
        actions={
          <Link to="/settings">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Settings aria-hidden="true" className="h-4 w-4" />}
            >
              Edit Profile &amp; Settings
            </Button>
          </Link>
        }
      />

      {/* Profile Header Card with Level Ring & Stat Blocks */}
      <Card className="p-6">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="relative inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-fc-primary via-fc-violet to-fuchsia-500 p-1 shadow-sm">
              <div className="rounded-full bg-fc-card p-0.5">
                <Avatar
                  src={user?.avatarUrl}
                  name={displayName}
                  size="lg"
                />
              </div>
              {studentProfile ? (
                <span className="absolute -bottom-1 rounded-full border border-white bg-fc-primary px-2 py-0.5 font-mono text-[10px] font-bold text-white shadow-xs">
                  {studentProfile.xpTotal} XP
                </span>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-extrabold tracking-tight text-fc-ink">
                  {displayName}
                </h2>
                <Badge variant="indigo">
                  {primaryMembership?.role ?? 'STUDENT'}
                </Badge>
              </div>

              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fc-ink-secondary">
                <span className="inline-flex items-center gap-1">
                  <GraduationCap
                    aria-hidden="true"
                    className="h-4 w-4 text-fc-primary"
                  />
                  {tenantId || 'Personal Workspace'}
                </span>
                {department ? <span>· {department}</span> : null}
                {studentProfile?.batch ? (
                  <span>· Batch {studentProfile.batch}</span>
                ) : null}
                {studentProfile?.graduationYear ? (
                  <span>· Class of {studentProfile.graduationYear}</span>
                ) : null}
                {studentProfile?.rollNumber ? (
                  <span className="font-mono text-xs text-fc-ink-muted">
                    ({studentProfile.rollNumber})
                  </span>
                ) : null}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-fc-ink-muted">
                <span>{user?.email ?? 'Email unavailable'}</span>
                {data.githubUrl ? (
                  <a
                    href={data.githubUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-fc-primary hover:underline"
                  >
                    <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
                    GitHub
                  </a>
                ) : null}
                {data.linkedinUrl ? (
                  <a
                    href={data.linkedinUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-fc-primary hover:underline"
                  >
                    <Link2 aria-hidden="true" className="h-3.5 w-3.5" />
                    LinkedIn
                  </a>
                ) : null}
                {data.portfolioUrl ? (
                  <a
                    href={data.portfolioUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-fc-primary hover:underline"
                  >
                    <Globe aria-hidden="true" className="h-3.5 w-3.5" />
                    Portfolio
                  </a>
                ) : null}
              </div>
            </div>
          </div>

          {/* 4 Inline Stat Blocks (strictly real data or "—") */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:shrink-0">
            <div className="rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 text-center">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                Solved
              </p>
              <p className="mt-1 font-display text-lg font-extrabold text-fc-ink">
                {solvedDisplay}
              </p>
            </div>
            <div className="rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 text-center">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                Total XP
              </p>
              <p className="mt-1 font-display text-lg font-extrabold text-fc-ink">
                {studentProfile ? studentProfile.xpTotal : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 text-center">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                Rating
              </p>
              <p className="mt-1 font-display text-lg font-extrabold text-fc-ink">
                {data.contestRating !== undefined && data.contestRating !== null
                  ? data.contestRating
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-fc-border bg-fc-canvas px-4 py-3 text-center">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                Global Rank
              </p>
              <p className="mt-1 font-display text-lg font-extrabold text-fc-ink">
                {data.globalRank !== undefined && data.globalRank !== null
                  ? `#${data.globalRank}`
                  : '—'}
              </p>
            </div>
          </div>
        </div>
      </Card>

      {/* Prominent Grounded Zazu Mascot & Encouragement Banner */}
      <section
        aria-label="Zazu encouragement companion"
        className="relative overflow-hidden rounded-2xl border-2 border-[#6B4FD1]/65 bg-gradient-to-r from-[#120D28] via-[#1C133E] to-[#2B1854] px-6 py-5 text-white shadow-[0_20px_50px_-24px_rgba(109,40,217,0.5)]"
      >
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-2">
            <ZazuCompanion
              mood={zazuMood}
              message={zazuMessage}
              surface="dark"
              size="sm"
              alt="Zazu standing on a platform and cheering you on"
            />
            <p className="text-xs text-violet-200/85">
              {submissions.length > 0
                ? `${submissions.length} recorded ${submissions.length === 1 ? 'submission' : 'submissions'}${acceptanceRate !== null ? ` · ${acceptanceRate}% acceptance rate` : ''}.`
                : 'Open a problem in your workspace whenever you are ready for your first submission.'}
            </p>
          </div>

          <Link to="/problems" className="shrink-0">
            <Button
              size="sm"
              className="bg-violet-600 text-white hover:bg-violet-500"
            >
              Practice Problems
            </Button>
          </Link>
        </div>
      </section>

      {/* Main 2-Column Student 360 Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Bio, Skills & Placement Readiness Evidence */}
        <div className="space-y-6 lg:col-span-5">
          <Card className="space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-fc-ink">
                About &amp; Skills
              </h3>
              {studentProfile?.preferredLanguage ? (
                <Badge variant="sky">{studentProfile.preferredLanguage}</Badge>
              ) : null}
            </div>

            <p className="text-sm leading-relaxed text-fc-ink-secondary">
              {studentProfile?.bio?.trim()
                ? studentProfile.bio
                : 'No bio added yet. Update your academic bio, links, and preferred programming language in Settings.'}
            </p>

            <div className="space-y-2">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                Skills &amp; Topic Mastery
              </p>
              {studentProfile && studentProfile.skills.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {studentProfile.skills.map((skill) => {
                    const score = skillSnapshot?.topicScores[skill];
                    return (
                      <li
                        key={skill}
                        className="rounded-lg border border-fc-border bg-fc-canvas px-3 py-1 font-mono text-xs font-medium text-fc-ink"
                      >
                        {skill}
                        {score !== undefined ? ` · ${score}%` : ''}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-fc-ink-muted">
                  No verified skill tags recorded yet.
                </p>
              )}
            </div>

            {data.learningGoals && data.learningGoals.length > 0 ? (
              <div className="space-y-2 border-t border-fc-border pt-3">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                  Learning Goals
                </p>
                <ul className="list-disc space-y-1 pl-4 text-xs text-fc-ink-secondary">
                  {data.learningGoals.map((goal) => (
                    <li key={goal}>{goal}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>

          {/* Placement Readiness Evidence Card (SRS §10.5) */}
          <Card className="space-y-4 p-6">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-fc-ink">
                  Placement Readiness Evidence
                </h3>
                <p className="mt-0.5 text-xs font-medium text-amber-800">
                  Evidence summary — not a placement guarantee.
                </p>
              </div>
              <ShieldCheck
                aria-hidden="true"
                className="h-5 w-5 shrink-0 text-fc-primary"
              />
            </div>

            <ul className="space-y-2.5">
              {placementCategories.map((cat) => (
                <li
                  key={cat.id}
                  className="rounded-xl border border-fc-border bg-fc-canvas p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-fc-ink">
                      {cat.label}
                    </span>
                    <span className="font-mono font-semibold text-fc-primary">
                      {cat.score !== undefined ? `${cat.score}%` : 'No evidence'}
                    </span>
                  </div>
                  {cat.evidenceSummary ? (
                    <p className="mt-1 text-fc-ink-secondary">
                      Strengths: {cat.evidenceSummary}
                    </p>
                  ) : null}
                  {cat.gapSummary ? (
                    <p className="mt-0.5 text-fc-ink-muted">
                      Gaps: {cat.gapSummary}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>

            {skillSnapshot ? (
              <div className="flex flex-wrap gap-3 border-t border-fc-border pt-3 font-mono text-[11px] text-fc-ink-secondary">
                <span>
                  Easy: {skillSnapshot.solvedByDifficulty[DifficultyLevel.EASY]}
                </span>
                <span>
                  Medium:{' '}
                  {skillSnapshot.solvedByDifficulty[DifficultyLevel.MEDIUM]}
                </span>
                <span>
                  Hard: {skillSnapshot.solvedByDifficulty[DifficultyLevel.HARD]}
                </span>
              </div>
            ) : null}
          </Card>
        </div>

        {/* Right Column: Heatmap, Badges & Streak, Growth Timeline, Certificates */}
        <div className="space-y-6 lg:col-span-7">
          <Card className="space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-fc-ink">
                  12-Month Activity Heatmap
                </h3>
                <p className="text-xs text-fc-ink-secondary">
                  Daily coding submissions and verified learning events.
                </p>
              </div>
              {acceptanceRate !== null ? (
                <Badge variant="success">
                  {acceptanceRate}% Acceptance ({acceptedCount}/
                  {submissions.length})
                </Badge>
              ) : null}
            </div>

            {submissionsLoading ? (
              <Skeleton className="h-28 w-full rounded-xl" />
            ) : (
              <ActivityHeatmap
                submissions={submissions}
                activityEvents={activityEvents}
              />
            )}
          </Card>

          <div className="grid gap-6 sm:grid-cols-2">
            {/* Badges, Streak & Membership */}
            <Card className="space-y-4 p-6">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-fc-ink">
                  Streak &amp; Badges
                </h3>
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-800">
                  <Flame aria-hidden="true" className="h-3.5 w-3.5" />
                  {studentProfile ? `${studentProfile.streakDays}d` : '0d'}
                </span>
              </div>

              <div className="space-y-1 text-xs text-fc-ink-secondary">
                <p>
                  Member since:{' '}
                  <strong className="text-fc-ink">
                    {formatDate(
                      primaryMembership?.joinedAt ?? user?.createdAt,
                    )}
                  </strong>
                </p>
                <p>
                  Last login:{' '}
                  <strong className="text-fc-ink">
                    {formatDate(user?.lastLoginAt)}
                  </strong>
                </p>
              </div>

              {badges.length > 0 ? (
                <ul className="space-y-2">
                  {badges.map((badge) => (
                    <li
                      key={badge.id}
                      className="flex items-start gap-2.5 rounded-xl border border-fc-border bg-fc-canvas p-2.5 text-xs"
                    >
                      <Award
                        aria-hidden="true"
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-500"
                      />
                      <div>
                        <p className="font-semibold text-fc-ink">
                          {badge.title}
                        </p>
                        <p className="text-fc-ink-muted">
                          {badge.description}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-fc-ink-muted">
                  No achievement badges earned yet.
                </p>
              )}
            </Card>

            {/* Growth Timeline */}
            <Card className="space-y-4 p-6">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-fc-ink">
                  Growth Timeline
                </h3>
                <TrendingUp
                  aria-hidden="true"
                  className="h-4 w-4 text-fc-primary"
                />
              </div>

              {growthEvents.length > 0 ? (
                <ul className="space-y-2.5">
                  {growthEvents.slice(0, 5).map((evt) => (
                    <li
                      key={evt.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-fc-border bg-fc-canvas px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-fc-ink">
                          {evt.metric}
                        </p>
                        <p className="text-fc-ink-muted">
                          {formatDate(evt.occurredAt)}
                        </p>
                      </div>
                      <Badge variant="success">
                        +{evt.delta} ({evt.newValue})
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-fc-ink-muted">
                  Verified growth milestones will appear here as your skill
                  evidence updates.
                </p>
              )}
            </Card>
          </div>

          {/* Earned Certificates */}
          <Card className="space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-fc-ink">
                Earned Certificates
              </h3>
              <Link
                to="/certificates"
                className="text-xs font-semibold text-fc-primary hover:underline"
              >
                All certificates
              </Link>
            </div>

            {certificates.length === 0 ? (
              <EmptyState
                icon={<Award aria-hidden="true" className="h-5 w-5" />}
                title="No certificates issued yet"
                description="Completed courses and verified assessments with issued certificates will appear here with public verification links."
              />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {certificates.map((cert) => (
                  <li
                    key={cert.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-fc-border bg-fc-canvas p-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="truncate font-display text-sm font-bold text-fc-ink">
                        {cert.title}
                      </p>
                      <p className="font-mono text-[11px] text-fc-ink-muted">
                        Code: {cert.verificationCode}
                      </p>
                      <p className="inline-flex items-center gap-1 text-[11px] text-fc-success">
                        <CheckCircle2
                          aria-hidden="true"
                          className="h-3.5 w-3.5"
                        />
                        Issued {formatDate(cert.issuedAt)}
                      </p>
                    </div>
                    <Link
                      to={`/certificates/verify/${encodeURIComponent(cert.verificationCode)}`}
                      aria-label={`Verify ${cert.title}`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-fc-border bg-fc-card text-fc-primary hover:bg-fc-primary-soft"
                    >
                      <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

export function ProfilePage(props: ProfilePageProps): ReactElement {
  return (
    <AppShell topNavTitle="My Profile" topNavSubtitle="Student 360">
      <ProfileContent {...props} />
    </AppShell>
  );
}

export default ProfilePage;
