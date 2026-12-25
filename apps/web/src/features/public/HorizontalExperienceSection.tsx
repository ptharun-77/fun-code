import { Badge, ZazuCompanion, type ZazuMood } from '@fun-code/ui';
import {
  BarChart3,
  Briefcase,
  Code2,
  Compass,
  type LucideIcon,
  Trophy,
} from 'lucide-react';
import {
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react';

interface ExperiencePanel {
  id: string;
  step: string;
  title: string;
  summary: string;
  bullets: readonly string[];
  zazuMood: ZazuMood;
  zazuLine: string;
  icon: LucideIcon;
  accentClass: string;
}

const EXPERIENCE_PANELS: readonly ExperiencePanel[] = [
  {
    id: 'learn',
    step: '01',
    title: 'Learn with Direction',
    summary:
      'Follow structured courses and institution learning paths designed to build lasting programming fundamentals.',
    bullets: [
      'Structured courses, modules, and curated study plans',
      'Guided lessons and prerequisite-aware progression',
      'Clear alignment with department & batch objectives',
    ],
    zazuMood: 'welcome',
    zazuLine: 'Step 1: Start with a clear learning path!',
    icon: Compass,
    accentClass: 'text-violet-200 bg-violet-600/25 border border-violet-300/25',
  },
  {
    id: 'practice',
    step: '02',
    title: 'Practice Real Coding',
    summary:
      'Write, test, and submit solutions in a browser-based Monaco workspace backed by isolated judge containers.',
    bullets: [
      'Multi-language runtime registry with starter code',
      'Separate sample runs and official hidden-test judging',
      'Real-time status streaming & Socratic paste coaching',
    ],
    zazuMood: 'encouragement',
    zazuLine: 'Step 2: Run sample cases and test your logic!',
    icon: Code2,
    accentClass: 'text-emerald-300 bg-emerald-500/20 border border-emerald-400/25',
  },
  {
    id: 'compete',
    step: '03',
    title: 'Compete and Improve',
    summary:
      'Challenge yourself in timed campus contests, rated rounds, and tenant-scoped leaderboards.',
    bullets: [
      'Timed coding contests & cohort assessments',
      'Tenant-isolated rankings and fair evaluation',
      'Gradual progression from Easy to Hard problems',
    ],
    zazuMood: 'returning',
    zazuLine: 'Step 3: Climb the leaderboard at your pace!',
    icon: Trophy,
    accentClass: 'text-amber-300 bg-amber-500/20 border border-amber-400/25',
  },
  {
    id: 'growth',
    step: '04',
    title: 'Understand Your Growth',
    summary:
      'Track demonstrable skill mastery, consistency, and evidence-based recommendations rather than raw counts alone.',
    bullets: [
      'Topic mastery snapshots with confidence & evidence',
      '12-month activity heatmap and growth timeline',
      'Targeted next-step practice when gaps appear',
    ],
    zazuMood: 'encouragement',
    zazuLine: 'Step 4: Watch your skill map grow stronger!',
    icon: BarChart3,
    accentClass: 'text-sky-300 bg-sky-500/20 border border-sky-400/25',
  },
  {
    id: 'career',
    step: '05',
    title: 'Prepare for Your Career',
    summary:
      'Bring together interview practice, core CS fundamentals, projects, and verifiable certificates.',
    bullets: [
      'Core CS coverage: OS, DBMS, Networks & OOP',
      'Honest placement-readiness evidence summaries',
      'Verifiable completion certificates for recruiters',
    ],
    zazuMood: 'accepted',
    zazuLine: 'Step 5: Ready to showcase verified skills!',
    icon: Briefcase,
    accentClass: 'text-fuchsia-200 bg-fuchsia-500/20 border border-fuchsia-400/25',
  },
];

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function HorizontalExperienceSection(): ReactElement {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() =>
    prefersReducedMotion(),
  );
  const [manualIndex, setManualIndex] = useState<number | null>(null);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (): void => {
      setReducedMotion(media.matches);
    };
    media.addEventListener('change', onChange);
    return () => {
      media.removeEventListener('change', onChange);
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      return undefined;
    }

    let rafId = 0;
    const updateProgress = (): void => {
      const el = wrapperRef.current;
      if (!el) {
        return;
      }
      const rect = el.getBoundingClientRect();
      const scrollable = rect.height - window.innerHeight;
      if (scrollable <= 0) {
        return;
      }
      const next = Math.min(1, Math.max(0, -rect.top / scrollable));
      setManualIndex(null);
      setScrollProgress(next);
    };

    const onScroll = (): void => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(updateProgress);
    };

    updateProgress();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [reducedMotion]);

  const effectiveProgress =
    manualIndex !== null
      ? manualIndex / (EXPERIENCE_PANELS.length - 1)
      : scrollProgress;

  const activeIndex = Math.min(
    EXPERIENCE_PANELS.length - 1,
    Math.round(effectiveProgress * (EXPERIENCE_PANELS.length - 1)),
  );
  const activePanel = EXPERIENCE_PANELS[activeIndex] ?? EXPERIENCE_PANELS[0];
  if (!activePanel) {
    return <div />;
  }

  // 5 panels inside a 500%-wide track: translating -80% lands cleanly on panel 5
  const trackTranslatePercent = effectiveProgress * 80;
  // Scroll-linked Zazu travel across the bottom rail (0% -> 72%) + subtle sine bob
  const zazuTravelPercent = effectiveProgress * 72;
  const zazuBobPx = reducedMotion
    ? 0
    : Math.sin(effectiveProgress * Math.PI * 4) * 6;

  return (
    <section
      aria-labelledby="experience-heading"
      className="relative border-y border-white/10 bg-gradient-to-b from-[#0E0A1F] via-[#140E2C] to-[#120D28] text-[#F6F2FF]"
    >
      {/* Desktop Pinned Horizontal Scroll Container */}
      <div ref={wrapperRef} className="lg:h-[320vh]">
        <div className="mx-auto flex w-full max-w-7xl flex-col justify-between px-4 py-16 sm:px-6 lg:sticky lg:top-16 lg:h-[calc(100svh-4rem)] lg:overflow-hidden lg:px-8 lg:py-10">
          {/* Header + Progress Indicator */}
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="space-y-1.5">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.26em] text-fuchsia-300">
                THE FUN CODE EXPERIENCE
              </p>
              <h2
                id="experience-heading"
                className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl"
              >
                Designed for Your Coding Growth
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-xs font-bold text-violet-200">
                {String(activeIndex + 1).padStart(2, '0')} /{' '}
                {String(EXPERIENCE_PANELS.length).padStart(2, '0')}
              </span>
              <div
                role="tablist"
                aria-label="Experience panels"
                className="flex items-center gap-1.5"
              >
                {EXPERIENCE_PANELS.map((panel, idx) => (
                  <button
                    key={panel.id}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeIndex}
                    aria-label={`Panel ${panel.step}: ${panel.title}`}
                    onClick={() => {
                      setManualIndex(idx);
                    }}
                    className={`h-2 rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      idx === activeIndex
                        ? 'w-8 bg-fuchsia-400'
                        : 'w-2.5 bg-white/20 hover:bg-white/40'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Desktop Horizontal Track */}
          <div className="relative mt-6 hidden flex-1 flex-col justify-center overflow-hidden lg:flex">
            <div
              style={{
                width: `${EXPERIENCE_PANELS.length * 100}%`,
                transform: `translate3d(-${trackTranslatePercent}%, 0, 0)`,
              }}
              className="flex transition-transform duration-150 ease-out motion-reduce:transition-none"
            >
              {EXPERIENCE_PANELS.map((panel) => {
                const Icon = panel.icon;
                return (
                  <article
                    key={panel.id}
                    style={{ width: `${100 / EXPERIENCE_PANELS.length}%` }}
                    className="pr-4"
                  >
                    <div className="grid items-center gap-8 rounded-3xl border border-white/15 bg-[#171033]/90 p-8 shadow-[0_24px_60px_-24px_rgba(8,4,22,0.85)] backdrop-blur-md lg:grid-cols-12">
                      <div className="space-y-4 lg:col-span-7">
                        <div className="flex items-center gap-3">
                          <span
                            className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${panel.accentClass}`}
                          >
                            <Icon aria-hidden={true} className="h-5 w-5" />
                          </span>
                          <Badge
                            variant="indigo"
                            className="border-violet-300/30 bg-violet-500/20 text-violet-100"
                          >
                            Stage {panel.step}
                          </Badge>
                        </div>
                        <h3 className="font-display text-2xl font-extrabold text-white">
                          {panel.title}
                        </h3>
                        <p className="max-w-xl text-sm leading-relaxed text-violet-100/85">
                          {panel.summary}
                        </p>
                      </div>

                      <ul className="space-y-2.5 rounded-2xl border border-white/10 bg-[#0E0A1F]/70 p-5 lg:col-span-5">
                        {panel.bullets.map((bullet) => (
                          <li
                            key={bullet}
                            className="flex items-start gap-2.5 text-xs font-medium leading-relaxed text-violet-100/85"
                          >
                            <span
                              aria-hidden="true"
                              className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-fuchsia-400"
                            />
                            <span>{bullet}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Scroll-Linked Moving Zazu Companion Rail */}
            <div className="relative mt-5 h-28 border-t border-white/10 pt-3">
              <div
                aria-hidden="true"
                className="h-1.5 w-full overflow-hidden rounded-full bg-white/10"
              >
                <div
                  style={{ width: `${Math.max(10, effectiveProgress * 100)}%` }}
                  className="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-400 transition-all duration-150"
                />
              </div>

              <div
                style={{
                  transform: `translate3d(${zazuTravelPercent}%, ${zazuBobPx}px, 0)`,
                }}
                className="mt-2 w-full transition-transform duration-150 ease-out motion-reduce:transform-none"
              >
                <ZazuCompanion
                  mood={activePanel.zazuMood}
                  message={activePanel.zazuLine}
                  surface="dark"
                  size="sm"
                  interactive={false}
                  alt="Zazu traveling along the FUN CODE learning journey"
                />
              </div>
            </div>
          </div>

          {/* Mobile & Tablet Stacked Experience + Responsive Zazu */}
          <div className="mt-8 space-y-4 lg:hidden">
            <div className="rounded-2xl border border-white/15 bg-[#171033]/85 p-4 backdrop-blur-md">
              <ZazuCompanion
                mood={activePanel.zazuMood}
                message={activePanel.zazuLine}
                surface="dark"
                size="sm"
                alt="Zazu guiding you through the FUN CODE learning journey"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {EXPERIENCE_PANELS.map((panel) => {
                const Icon = panel.icon;
                return (
                  <article
                    key={panel.id}
                    className="space-y-3 rounded-2xl border border-white/15 bg-[#171033]/85 p-5 shadow-fc-card backdrop-blur-md"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${panel.accentClass}`}
                      >
                        <Icon aria-hidden={true} className="h-4 w-4" />
                      </span>
                      <Badge
                        variant="indigo"
                        className="border-violet-300/30 bg-violet-500/20 text-violet-100"
                      >
                        Stage {panel.step}
                      </Badge>
                    </div>
                    <h3 className="font-display text-lg font-bold text-white">
                      {panel.title}
                    </h3>
                    <p className="text-xs leading-relaxed text-violet-100/80">
                      {panel.summary}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
