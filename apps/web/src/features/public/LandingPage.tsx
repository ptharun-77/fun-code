import { AccountStatus } from '@fun-code/contracts';
import { Badge, Button, ZazuCompanion } from '@fun-code/ui';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  GraduationCap,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trophy,
} from 'lucide-react';
import {
  lazy,
  type ReactElement,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import './astral-landing.css';
import {
  ASTRAL_ASSET_MANIFEST,
  ASTRAL_MENTOR_COMMENTS,
  AstralFireflies,
  AstralHeroFallback,
} from './AstralWelcomeHero';
import { HorizontalExperienceSection } from './HorizontalExperienceSection';
import { InteractiveLearningPreview } from './InteractiveLearningPreview';
import { PublicFooter } from './PublicFooter';
import { PublicNavbar } from './PublicNavbar';
import { SubjectExplorerSection } from './SubjectExplorerSection';

const AstralWelcomeHero = lazy(() => import('./AstralWelcomeHero'));

const SUPPORTED_LANGUAGES = [
  'Python',
  'TypeScript',
  'JavaScript',
  'C++',
  'Java',
] as const;

const PLATFORM_CAPABILITIES = [
  {
    eyebrow: '01 · Execution',
    title: 'Real-Time Sandboxed Judge',
    description:
      'Execute Python, JavaScript, TypeScript, C++, and Java in isolated containers with instant WebSocket verdict streaming.',
    badge: 'Live Verdicts',
    variant: 'indigo' as const,
    icon: Terminal,
    accentGlow: 'from-violet-500/30 via-indigo-500/20 to-fuchsia-500/25',
    detail: 'Isolated Docker sandboxes with per-test runtime & memory telemetry.',
  },
  {
    eyebrow: '02 · Guidance',
    title: 'Socratic AI Mentor',
    description:
      'Contextual hints, complexity feedback, and debugging nudges that guide learners toward solutions without spoiling answers.',
    badge: 'AI Guided',
    variant: 'sky' as const,
    icon: Sparkles,
    accentGlow: 'from-sky-400/25 via-violet-500/25 to-fuchsia-400/20',
    detail: 'Pedagogical hints calibrated to your current code & test output.',
  },
  {
    eyebrow: '03 · Competition',
    title: 'Rated Contests & Labs',
    description:
      'Run timed coding assessments, cohort assignments, and live leaderboards scoped cleanly to each institution.',
    badge: 'Cohort Ready',
    variant: 'warning' as const,
    icon: Trophy,
    accentGlow: 'from-amber-400/25 via-fuchsia-500/20 to-violet-600/25',
    detail: 'Multi-tenant RBAC keeps every campus cohort & leaderboard isolated.',
  },
  {
    eyebrow: '04 · Credentials',
    title: 'Verifiable Certificates',
    description:
      'Issue tamper-evident PDF completion certificates backed by public verification codes and skill snapshots.',
    badge: 'Verified',
    variant: 'success' as const,
    icon: Award,
    accentGlow: 'from-emerald-400/25 via-violet-500/20 to-indigo-500/25',
    detail: 'Cryptographic verification codes ready for recruiters & transcripts.',
  },
] as const;

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Join your institution cohort',
    description:
      'Sign in with your verified academic account or accept your campus invitation to access assigned labs.',
  },
  {
    step: '02',
    title: 'Code, test, and iterate live',
    description:
      'Write solutions in the browser, run against sample cases, and watch judge test suites stream in real time.',
  },
  {
    step: '03',
    title: 'Master concepts with analytics',
    description:
      'Review runtime, memory, topic mastery snapshots, and Socratic AI feedback across every submission.',
  },
] as const;

function useScrollReveal(): React.RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return undefined;
    }

    if (
      typeof window === 'undefined' ||
      typeof IntersectionObserver === 'undefined'
    ) {
      el.setAttribute('data-visible', 'true');
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute('data-visible', 'true');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.18 },
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  return ref;
}

export function LandingPage(): ReactElement {
  const { firebaseUser, user } = useAuth();
  const isAuthenticated =
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE;

  const [activeCapIndex, setActiveCapIndex] = useState(0);
  const sanctumRevealRef = useScrollReveal();
  const deckRevealRef = useScrollReveal();
  const workflowRevealRef = useScrollReveal();

  const stepCapability = useCallback((dir: 1 | -1) => {
    setActiveCapIndex(
      (prev) =>
        (prev + dir + PLATFORM_CAPABILITIES.length) %
        PLATFORM_CAPABILITIES.length,
    );
  }, []);

  const activeCap =
    PLATFORM_CAPABILITIES[activeCapIndex] ?? PLATFORM_CAPABILITIES[0];
  const ActiveCapIcon = activeCap.icon;

  return (
    <div className="min-h-screen flex flex-col bg-[#0E0A1F] text-[#F6F2FF]">
      <PublicNavbar />

      <main className="flex-1">
        {/* ACT 1: Full-Viewport Multi-Plane Twilight Citadel Hero */}
        <section
          id="top"
          className="relative flex min-h-svh items-center overflow-hidden bg-[#0E0A1F] pt-16 text-white"
        >
          <Suspense
            fallback={
              <AstralHeroFallback comment={ASTRAL_MENTOR_COMMENTS[0]} />
            }
          >
            <AstralWelcomeHero />
          </Suspense>

          <div className="relative z-30 mx-auto w-full max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24">
            <div className="max-w-xl space-y-6">
              <div className="astral-rise-in astral-delay-1">
                <Badge
                  variant="indigo"
                  className="border-violet-300/35 bg-violet-500/20 text-violet-100 backdrop-blur-md"
                >
                  <Sparkles
                    aria-hidden="true"
                    className="h-3.5 w-3.5 text-pink-300"
                  />
                  Hello, Future Developer!
                </Badge>
              </div>

              <div className="astral-rise-in astral-delay-2 space-y-3">
                <h1 className="font-display text-4xl font-extrabold tracking-tight text-white drop-shadow-[0_6px_28px_rgba(8,4,22,0.75)] sm:text-6xl lg:leading-[1.04]">
                  Welcome to{' '}
                  <span className="bg-gradient-to-r from-violet-200 via-fuchsia-300 to-pink-300 bg-clip-text text-transparent">
                    FUN CODE.
                  </span>
                </h1>
                <p className="font-display text-xl font-bold text-violet-100 sm:text-2xl">
                  Start your coding journey.
                </p>
              </div>

              <p className="astral-rise-in astral-delay-3 max-w-lg text-base leading-relaxed text-violet-100/90 sm:text-lg">
                An expansive coding universe uniting sandboxed execution,
                real-time judge verdicts, structured coursework, and Socratic AI
                mentorship for modern campuses.
              </p>

              <div className="astral-rise-in astral-delay-4 flex flex-wrap items-center gap-3.5 pt-1">
                {isAuthenticated ? (
                  <Link to="/dashboard">
                    <Button
                      size="lg"
                      className="bg-violet-600 text-white shadow-lg shadow-violet-950/60 transition-transform duration-300 hover:-translate-y-0.5 hover:bg-violet-500"
                      rightIcon={
                        <ArrowRight aria-hidden="true" className="h-4 w-4" />
                      }
                    >
                      Open Workspace
                    </Button>
                  </Link>
                ) : (
                  <>
                    <Link to="/signup">
                      <Button
                        size="lg"
                        className="bg-violet-600 text-white shadow-lg shadow-violet-950/60 transition-transform duration-300 hover:-translate-y-0.5 hover:bg-violet-500"
                        rightIcon={
                          <ArrowRight aria-hidden="true" className="h-4 w-4" />
                        }
                      >
                        Get Started
                      </Button>
                    </Link>
                    <Link to="/login">
                      <Button
                        variant="secondary"
                        size="lg"
                        className="border-white/25 bg-white/10 text-white backdrop-blur-md transition-transform duration-300 hover:-translate-y-0.5 hover:bg-white/20"
                      >
                        Login
                      </Button>
                    </Link>
                  </>
                )}
              </div>

              <div className="astral-rise-in astral-delay-4 flex flex-wrap items-center gap-x-6 gap-y-2 pt-3 text-xs font-semibold text-violet-200/85">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2
                    aria-hidden="true"
                    className="h-4 w-4 text-emerald-400"
                  />
                  5+ judge languages
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck
                    aria-hidden="true"
                    className="h-4 w-4 text-violet-300"
                  />
                  Multi-tenant RBAC
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Cpu aria-hidden="true" className="h-4 w-4 text-pink-300" />
                  Isolated Docker execution
                </span>
              </div>

              {/* Mobile-only Zazu companion strip so Zazu stays visible and grounded on small screens */}
              <div className="pt-4 md:hidden">
                <ZazuCompanion
                  mood="welcome"
                  message={ASTRAL_MENTOR_COMMENTS[0]}
                  surface="dark"
                  size="sm"
                  imageSrc={ASTRAL_ASSET_MANIFEST.byteWave}
                  alt="Zazu waving in a cobalt-blue hoodie"
                />
              </div>
            </div>
          </div>
        </section>

        {/* ACT 2: Editorial Sanctum Scene — "Magical outside. Focused inside." */}
        <section
          aria-labelledby="sanctum-title"
          className="relative flex min-h-[580px] items-center overflow-hidden bg-[#0E0A1F] py-24 sm:py-28"
        >
          <img
            src={ASTRAL_ASSET_MANIFEST.envSanctumInterior}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-85"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0E0A1F] via-[#0E0A1F]/88 to-[#0E0A1F]/25"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-[#0E0A1F] to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#140E2C] to-transparent"
          />
          <AstralFireflies count={14} seed={77} />

          <div
            ref={sanctumRevealRef}
            data-visible="false"
            className="astral-reveal relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8"
          >
            <div className="max-w-xl space-y-6">
              <p className="font-mono text-xs uppercase tracking-[0.28em] text-fuchsia-300">
                Built for Modern CS Education
              </p>
              <h2
                id="sanctum-title"
                className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-5xl sm:leading-[1.08]"
              >
                Magical outside.{' '}
                <span className="bg-gradient-to-r from-violet-300 to-pink-300 bg-clip-text text-transparent">
                  Focused inside.
                </span>
              </h2>
              <p className="text-base leading-relaxed text-violet-100/85 sm:text-lg">
                Students step into an inspiring coding universe while
                instructors and campuses gain fast judge feedback loops,
                academic integrity guardrails, and clear cohort visibility.
              </p>
              <ul
                aria-label="Supported programming languages"
                className="flex flex-wrap gap-2.5 pt-2"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <li
                    key={lang}
                    className="rounded-lg border border-violet-300/25 bg-[#171033]/80 px-3.5 py-1.5 font-mono text-xs font-medium text-violet-100 backdrop-blur-sm"
                  >
                    {lang}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Reference 1: Explore What You Can Learn (Subject Explorer) */}
        <SubjectExplorerSection />

        {/* Reference 2: Scroll-Driven Horizontal Experience with Moving Zazu */}
        <HorizontalExperienceSection />

        {/* Reference 3: Interactive Concept Learning Preview (Binary Search) */}
        <InteractiveLearningPreview />

        {/* ACT 3: Interactive Astral Capabilities Deck (#features) */}
        <section
          id="features"
          aria-roledescription="carousel"
          aria-label="Platform capabilities"
          className="relative overflow-hidden bg-gradient-to-b from-[#140E2C] via-[#1B1239] to-[#120D28] py-24 sm:py-28"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[620px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-violet-600/15 blur-3xl"
          />

          <div
            ref={deckRevealRef}
            data-visible="false"
            className="astral-reveal relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8"
          >
            <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
              <div className="max-w-2xl space-y-2.5">
                <p className="font-mono text-xs uppercase tracking-[0.28em] text-fuchsia-300">
                  Core Capabilities
                </p>
                <h2 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  Everything campuses need to teach and judge code
                </h2>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    stepCapability(-1);
                  }}
                  aria-label="Previous capability"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/20 bg-[#171033]/90 text-violet-100 transition-all hover:border-fuchsia-400/60 hover:bg-violet-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  <ChevronLeft aria-hidden="true" className="h-5 w-5" />
                </button>
                <span className="font-mono text-xs tracking-widest text-violet-200">
                  {String(activeCapIndex + 1).padStart(2, '0')} /{' '}
                  {String(PLATFORM_CAPABILITIES.length).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    stepCapability(1);
                  }}
                  aria-label="Next capability"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/20 bg-[#171033]/90 text-violet-100 transition-all hover:border-fuchsia-400/60 hover:bg-violet-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  <ChevronRight aria-hidden="true" className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="mt-12 grid items-center gap-8 lg:grid-cols-12 lg:gap-10">
              {/* Left: Ornate Active Capability Artifact Card */}
              <div className="lg:col-span-6">
                <div
                  aria-live="polite"
                  className="relative rounded-2xl border-2 border-[#6B4FD1]/80 bg-[#171033]/95 p-8 shadow-[0_28px_70px_-20px_rgba(109,40,217,0.55)] backdrop-blur-md transition-all duration-500"
                >
                  {/* Ornate diamond corners inspired by KAMUI framing */}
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

                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 rounded-2xl bg-gradient-to-br ${activeCap.accentGlow} opacity-45`}
                  />

                  <div className="relative z-10 space-y-5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-xs uppercase tracking-widest text-violet-200">
                        {activeCap.eyebrow}
                      </span>
                      <Badge variant={activeCap.variant}>
                        {activeCap.badge}
                      </Badge>
                    </div>

                    <div className="flex items-center gap-4">
                      <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-violet-300/30 bg-violet-600/30 text-violet-100">
                        <ActiveCapIcon aria-hidden="true" className="h-6 w-6" />
                      </span>
                      <h3 className="font-display text-2xl font-bold text-white">
                        {activeCap.title}
                      </h3>
                    </div>

                    <p className="text-base leading-relaxed text-violet-100/90">
                      {activeCap.description}
                    </p>

                    <div className="border-t border-white/15 pt-4 font-mono text-xs text-violet-200/85">
                      {activeCap.detail}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: Interactive Capability Selector Index */}
              <div className="grid gap-3 sm:grid-cols-2 lg:col-span-6 lg:grid-cols-1">
                {PLATFORM_CAPABILITIES.map((item, idx) => {
                  const Icon = item.icon;
                  const isActive = idx === activeCapIndex;
                  return (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => {
                        setActiveCapIndex(idx);
                      }}
                      aria-pressed={isActive}
                      className={`group flex w-full items-center gap-4 rounded-xl border px-4 py-3.5 text-left transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                        isActive
                          ? 'border-fuchsia-400/70 bg-[#231747] shadow-lg shadow-violet-950/50'
                          : 'border-white/10 bg-[#171033]/60 hover:border-violet-400/40 hover:bg-[#1E1442]'
                      }`}
                    >
                      <span
                        className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors ${
                          isActive
                            ? 'bg-violet-600 text-white'
                            : 'bg-white/5 text-violet-200 group-hover:bg-violet-600/40'
                        }`}
                      >
                        <Icon aria-hidden="true" className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-mono text-[11px] uppercase tracking-wider text-violet-300">
                          {item.eyebrow}
                        </p>
                        <p className="truncate font-display text-sm font-bold text-white">
                          {item.title}
                        </p>
                      </div>
                      <ArrowRight
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 transition-transform ${
                          isActive
                            ? 'translate-x-0.5 text-fuchsia-300'
                            : 'text-violet-300/50 group-hover:translate-x-0.5'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* ACT 4: Connected Learning Journey (#workflow) */}
        <section
          id="workflow"
          className="relative overflow-hidden border-t border-white/10 bg-[#F6F4FC] py-24 text-fc-ink sm:py-28"
        >
          <div
            ref={workflowRevealRef}
            data-visible="false"
            className="astral-reveal mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8"
          >
            <div className="grid items-center gap-12 lg:grid-cols-12">
              <div className="space-y-8 lg:col-span-6">
                <div className="space-y-2.5">
                  <p className="font-mono text-xs font-semibold uppercase tracking-[0.28em] text-violet-700">
                    Workflow
                  </p>
                  <h2 className="font-display text-3xl font-extrabold tracking-tight text-fc-ink sm:text-4xl">
                    From assignment launch to verified mastery
                  </h2>
                </div>

                <div className="relative space-y-6 pl-6 before:absolute before:bottom-3 before:left-2.5 before:top-3 before:w-px before:bg-gradient-to-b before:from-violet-400 before:via-fuchsia-400 before:to-violet-200">
                  {WORKFLOW_STEPS.map((item) => (
                    <div
                      key={item.step}
                      className="relative rounded-2xl border border-[#E2DCF5] bg-fc-card p-5 shadow-fc-card transition-all duration-200 hover:-translate-y-0.5 hover:border-violet-400/60 hover:shadow-fc-card-hover motion-reduce:transform-none"
                    >
                      <span
                        aria-hidden="true"
                        className="absolute -left-[22px] top-7 h-3 w-3 rounded-full border-2 border-violet-600 bg-white"
                      />
                      <span className="font-mono text-xs font-bold uppercase tracking-wider text-violet-700">
                        STEP {item.step}
                      </span>
                      <h3 className="mt-1 font-display text-lg font-bold text-fc-ink">
                        {item.title}
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-fc-ink-secondary">
                        {item.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Right: Ornate Astral Workspace Snapshot */}
              <div className="lg:col-span-6">
                <div className="relative rounded-2xl border-2 border-[#6B4FD1] bg-[#0E0A1F] p-6 text-white shadow-[0_28px_60px_-20px_rgba(26,19,51,0.45)]">
                  <span
                    aria-hidden="true"
                    className="absolute -left-1.5 -top-1.5 h-3.5 w-3.5 rotate-45 bg-fuchsia-400"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute -right-1.5 -top-1.5 h-3.5 w-3.5 rotate-45 bg-fuchsia-400"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-1.5 -left-1.5 h-3.5 w-3.5 rotate-45 bg-fuchsia-400"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 rotate-45 bg-fuchsia-400"
                  />

                  <div className="flex items-center justify-between border-b border-white/10 pb-3">
                    <div className="flex items-center gap-2 font-mono text-xs text-violet-200">
                      <Terminal
                        aria-hidden="true"
                        className="h-4 w-4 text-fuchsia-300"
                      />
                      <span>two_sum.py · Astral Judge</span>
                    </div>
                    <Badge variant="success">Accepted · 14 ms</Badge>
                  </div>

                  <pre className="mt-4 overflow-x-auto rounded-xl border border-white/10 bg-[#171033]/90 p-4 font-mono text-xs leading-relaxed text-violet-100">
                    <code>{`def solve(nums: list[int], target: int) -> list[int]:
    seen: dict[int, int] = {}
    for idx, value in enumerate(nums):
        complement = target - value
        if complement in seen:
            return [seen[complement], idx]
        seen[value] = idx
    return []`}</code>
                  </pre>

                  <div className="mt-4 flex items-start gap-3 rounded-xl border border-violet-400/25 bg-[#1B1239] p-3.5">
                    <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white">
                      <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                    </span>
                    <div className="text-xs leading-relaxed text-violet-100/90">
                      <span className="font-semibold text-fuchsia-300">
                        Socratic AI Mentor:
                      </span>{' '}
                      Your hash-map lookup runs in O(n) time. Ready to verify
                      edge cases with duplicate values?
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ACT 5: Institutions & Closing CTA (#institutions) */}
        <section
          id="institutions"
          className="relative overflow-hidden bg-gradient-to-br from-[#0E0A1F] via-[#1B1239] to-[#2B1755] text-white"
        >
          <AstralFireflies count={12} seed={91} />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-fuchsia-500/20 blur-3xl"
          />
          <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-col justify-between gap-6 px-4 py-20 sm:px-6 sm:py-24 lg:flex-row lg:items-center lg:px-8">
            <div className="max-w-2xl space-y-3">
              <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-[0.25em] text-fuchsia-300">
                <GraduationCap aria-hidden="true" className="h-4 w-4" />
                <span>Institutions &amp; Bootcamps</span>
              </div>
              <h2 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                Ready to launch your coding cohort on FUN CODE?
              </h2>
              <p className="text-sm text-violet-100/85 sm:text-base">
                Sign in with your college or organization credentials, or create
                your account to get started.
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-3.5">
              {isAuthenticated ? (
                <Link to="/dashboard">
                  <Button
                    size="lg"
                    className="bg-violet-600 text-white shadow-lg shadow-violet-950/50 hover:bg-violet-500"
                    rightIcon={
                      <ArrowRight aria-hidden="true" className="h-4 w-4" />
                    }
                  >
                    Open Workspace
                  </Button>
                </Link>
              ) : (
                <>
                  <Link to="/login">
                    <Button
                      variant="secondary"
                      size="lg"
                      className="border-white/25 bg-white/10 text-white backdrop-blur-md hover:bg-white/20"
                    >
                      Login
                    </Button>
                  </Link>
                  <Link to="/signup">
                    <Button
                      size="lg"
                      className="bg-violet-600 text-white shadow-lg shadow-violet-950/50 hover:bg-violet-500"
                      rightIcon={
                        <ArrowRight aria-hidden="true" className="h-4 w-4" />
                      }
                    >
                      Get Started
                    </Button>
                  </Link>
                </>
              )}
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
