import { Badge, Card, ZazuCompanion } from '@fun-code/ui';
import { ArrowLeft, Code2, ShieldCheck, Sparkles } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import '../public/astral-landing.css';

export type AuthLayoutVariant = 'login' | 'signup' | 'provisioning' | 'invite';

export interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
  variant?: AuthLayoutVariant;
}

const VARIANT_COPY: Record<
  AuthLayoutVariant,
  { eyebrow: string; heading: string; caption: string }
> = {
  login: {
    eyebrow: 'Astral Sanctum',
    heading: 'Welcome back, Developer',
    caption: 'Resume your labs, live judge verdicts, and AI mentorship.',
  },
  signup: {
    eyebrow: 'Begin Your Journey',
    heading: 'Enter the Coding Universe',
    caption: 'Sandboxed Judge · Socratic AI Mentor · Verified Growth',
  },
  provisioning: {
    eyebrow: 'Workspace Activation',
    heading: 'Preparing your workspace',
    caption: 'Your identity is verified while your campus profile syncs.',
  },
  invite: {
    eyebrow: 'Cohort Invitation',
    heading: 'Join your institution',
    caption: 'Verify your identity to activate your campus membership.',
  },
};

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
  variant = 'login',
}: AuthLayoutProps): ReactElement {
  const portal = VARIANT_COPY[variant];

  return (
    <div className="relative min-h-screen flex flex-col overflow-x-hidden bg-[#0E0A1F] text-[#F6F2FF]">
      {/* Subtle full-bleed Astral Sanctum atmospheric backdrop */}
      <img
        src="/images/astral/env-sanctum-interior.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-25"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#0E0A1F]/95 via-[#140E2C]/88 to-[#1F1240]/92"
      />
      <div
        aria-hidden="true"
        className="astral-glow-pulse pointer-events-none absolute -top-28 left-1/4 h-80 w-80 rounded-full bg-violet-600/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="astral-glow-pulse pointer-events-none absolute bottom-12 right-12 h-72 w-72 rounded-full bg-fuchsia-500/15 blur-3xl"
      />

      <header className="relative z-10 mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-sm font-medium text-violet-100 backdrop-blur-md transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          <span>Back to home</span>
        </Link>

        <Link
          to="/"
          className="inline-flex items-center gap-2.5 rounded-xl py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-sm">
            <Code2 aria-hidden="true" className="h-4 w-4" />
          </span>
          <span className="font-display text-base font-extrabold tracking-tight text-white">
            FUN CODE
          </span>
        </Link>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-8 sm:px-6 sm:py-12">
        <div className="grid w-full max-w-5xl items-center gap-8 lg:grid-cols-12 lg:gap-12">
          {/* Ornate Astral Coding Universe Visual Panel (Desktop lg+) */}
          <div className="astral-rise-in hidden lg:col-span-6 lg:block">
            <div className="relative rounded-2xl border-2 border-[#6B4FD1]/80 bg-[#171033]/90 p-3.5 shadow-[0_28px_70px_-20px_rgba(109,40,217,0.55)] backdrop-blur-md">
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

              <div className="relative aspect-[16/11] overflow-hidden rounded-xl border border-white/15 bg-[#0E0A1F]">
                <img
                  src="/images/astral/env-sanctum-interior.jpg"
                  alt="FUN CODE Astral Sanctum library-observatory"
                  className="h-full w-full object-cover object-right"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-[#0E0A1F] via-[#0E0A1F]/25 to-transparent"
                />
                <div className="absolute bottom-2 left-4">
                  <ZazuCompanion
                    mood={variant === 'login' ? 'returning' : 'welcome'}
                    surface="dark"
                    size="md"
                    showBubble={false}
                    interactive={false}
                    alt="Zazu standing inside the Astral Sanctum"
                  />
                </div>
                <div className="absolute right-4 top-4">
                  <Badge
                    variant="indigo"
                    className="border-violet-300/35 bg-[#171033]/85 text-violet-100 backdrop-blur-sm"
                  >
                    <Sparkles
                      aria-hidden="true"
                      className="h-3 w-3 text-pink-300"
                    />
                    {portal.eyebrow}
                  </Badge>
                </div>
              </div>

              <div className="mt-3.5 flex items-center justify-between gap-3 px-1.5 pb-0.5">
                <div className="min-w-0">
                  <p className="font-display text-sm font-bold text-white">
                    {portal.heading}
                  </p>
                  <p className="mt-0.5 text-xs text-violet-200/80">
                    {portal.caption}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Focused Form Column ("Magical outside. Focused inside.") */}
          <div className="astral-rise-in astral-delay-1 mx-auto w-full max-w-md space-y-5 lg:col-span-6">
            <div className="space-y-1.5 text-center lg:text-left">
              <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                {title}
              </h1>
              <p className="text-sm text-violet-200/85">{subtitle}</p>
            </div>

            <Card className="border-violet-300/30 bg-fc-card p-6 text-fc-ink shadow-[0_28px_70px_-20px_rgba(109,40,217,0.55)] sm:p-8">
              {children}
            </Card>

            {footer ? (
              <div className="text-center text-sm text-violet-200/85 lg:text-left">
                {footer}
              </div>
            ) : null}

            <p className="flex items-center justify-center gap-1.5 text-xs text-violet-200/70 lg:justify-start">
              <ShieldCheck
                aria-hidden="true"
                className="h-3.5 w-3.5 text-fuchsia-300"
              />
              <span>Protected by Firebase Authentication &amp; tenant RBAC</span>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
