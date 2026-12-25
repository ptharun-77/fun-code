import { AccountStatus, type Membership, type User } from '@fun-code/contracts';
import { Badge, Button, ZazuCompanion } from '@fun-code/ui';
import { ArrowRight, Code2, Radio, ShieldCheck, Sparkles } from 'lucide-react';
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import type { RealtimeConnectionStatus } from '../../contexts/RealtimeContext';

export interface StudentDashboardWelcomeProps {
  user: User | null;
  primaryMembership: Membership | null;
  realtimeStatus: RealtimeConnectionStatus;
}

function formatRealtimeLabel(status: RealtimeConnectionStatus): {
  label: string;
  variant: 'success' | 'warning' | 'indigo';
} {
  if (status === 'connected' || status === 'ready') {
    return { label: 'Live Judge Connected', variant: 'success' };
  }
  if (status === 'connecting') {
    return { label: 'Judge Connecting', variant: 'warning' };
  }
  return { label: 'Judge Offline', variant: 'indigo' };
}

export function StudentDashboardWelcome({
  user,
  primaryMembership,
  realtimeStatus,
}: StudentDashboardWelcomeProps): ReactElement {
  const displayName = user?.displayName.trim() || 'Student';
  const firstName = displayName.split(/\s+/)[0] ?? displayName;
  const judgeBadge = formatRealtimeLabel(realtimeStatus);

  return (
    <section
      aria-labelledby="dashboard-welcome-heading"
      className="relative overflow-hidden rounded-2xl border-2 border-[#6B4FD1]/65 bg-gradient-to-br from-[#120D28] via-[#1C133E] to-[#2B1854] p-6 text-white shadow-[0_24px_60px_-24px_rgba(109,40,217,0.5)] sm:p-8"
    >
      {/* Ornate diamond corner accents matching Astral Coding Universe */}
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

      {/* Subtle Sanctum backdrop on the right */}
      <img
        src="/images/astral/env-sanctum-interior.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 h-full w-2/3 object-cover object-right opacity-25 mix-blend-lighten"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#120D28] via-[#120D28]/88 to-transparent"
      />

      <div className="relative z-10 flex flex-col justify-between gap-6 md:flex-row md:items-center">
        <div className="max-w-2xl space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="indigo"
              className="border-violet-300/30 bg-violet-500/20 text-violet-100"
            >
              <Sparkles aria-hidden="true" className="h-3 w-3 text-pink-300" />
              Astral Student Workspace
            </Badge>
            <Badge variant={judgeBadge.variant}>
              <Radio aria-hidden="true" className="h-3 w-3" />
              {judgeBadge.label}
            </Badge>
          </div>

          <div className="space-y-1.5">
            <h1
              id="dashboard-welcome-heading"
              className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl"
            >
              Welcome back, {firstName}
            </h1>
            <p className="text-sm leading-relaxed text-violet-100/85 sm:text-base">
              Pick up your coursework, run code against isolated test suites,
              and review guided AI Mentor feedback.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-violet-200/85">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck
                aria-hidden="true"
                className="h-3.5 w-3.5 text-fuchsia-300"
              />
              Status:{' '}
              {user?.status === AccountStatus.ACTIVE ? 'Active' : user?.status ?? 'Pending'}
            </span>
            {primaryMembership ? (
              <span>
                Cohort: <strong className="text-white">{primaryMembership.tenantId}</strong>
                {primaryMembership.department
                  ? ` · ${primaryMembership.department}`
                  : ''}
              </span>
            ) : (
              <span>No institution cohort linked yet</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link to="/problems">
              <Button
                size="md"
                className="bg-violet-600 text-white shadow-lg shadow-violet-950/50 hover:bg-violet-500"
                leftIcon={<Code2 aria-hidden="true" className="h-4 w-4" />}
                rightIcon={<ArrowRight aria-hidden="true" className="h-4 w-4" />}
              >
                Start Practicing
              </Button>
            </Link>
            <Link to="/ai-mentor">
              <Button
                variant="secondary"
                size="md"
                className="border-white/25 bg-white/10 text-white backdrop-blur-sm hover:bg-white/20"
                leftIcon={<Sparkles aria-hidden="true" className="h-4 w-4" />}
              >
                Open AI Mentor
              </Button>
            </Link>
          </div>
        </div>

        {/* Non-obstructive grounded Zazu companion on tablet & desktop */}
        <div className="hidden shrink-0 items-end md:flex">
          <ZazuCompanion
            mood="returning"
            surface="dark"
            size="md"
            showBubble={false}
            alt="Zazu standing beside your workspace summary"
          />
        </div>
      </div>
    </section>
  );
}
