import {
  Binary,
  Code2,
  Cpu,
  Database,
  FileCode2,
  Layers,
  type LucideIcon,
  Sparkles,
  Terminal,
} from 'lucide-react';
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

interface SubjectCardItem {
  title: string;
  subtitle: string;
  to: string;
  icon: LucideIcon;
}

const TOP_SUBJECTS: readonly SubjectCardItem[] = [
  {
    title: 'Problem Solving',
    subtitle: 'Algorithmic thinking & logic',
    to: '/problems',
    icon: Sparkles,
  },
  {
    title: 'Data Structures & Algorithms',
    subtitle: 'Trees, graphs, DP & greedy',
    to: '/problems',
    icon: Binary,
  },
  {
    title: 'Python',
    subtitle: 'Clean scripting & problem solving',
    to: '/problems',
    icon: Terminal,
  },
  {
    title: 'Java',
    subtitle: 'Object-oriented systems & DSA',
    to: '/problems',
    icon: Code2,
  },
  {
    title: 'C++',
    subtitle: 'High-performance STL & memory',
    to: '/problems',
    icon: Cpu,
  },
  {
    title: 'JavaScript',
    subtitle: 'Modern browser & Node.js logic',
    to: '/problems',
    icon: FileCode2,
  },
  {
    title: 'SQL',
    subtitle: 'Relational queries & schemas',
    to: '/problems',
    icon: Database,
  },
  {
    title: 'Object-Oriented Programming',
    subtitle: 'Design patterns & abstractions',
    to: '/problems',
    icon: Layers,
  },
];

function SubjectGrid({
  items,
}: {
  items: readonly SubjectCardItem[];
}): ReactElement {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.title}
            to={item.to}
            className="group flex h-full items-start gap-3.5 rounded-2xl border border-white/15 bg-[#171033]/85 p-5 shadow-[0_16px_40px_-20px_rgba(8,4,22,0.75)] backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-400/60 hover:bg-[#231747] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 motion-reduce:transform-none"
          >
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-violet-300/25 bg-violet-600/25 text-violet-200 transition-colors duration-200 group-hover:bg-violet-600 group-hover:text-white">
              <Icon aria-hidden={true} className="h-5 w-5" />
            </span>
            <div className="min-w-0 space-y-1">
              <h3 className="font-display text-sm font-bold text-white group-hover:text-fuchsia-200">
                {item.title}
              </h3>
              <p className="text-xs leading-relaxed text-violet-200/80">
                {item.subtitle}
              </p>
            </div>
          </Link>
        );
      })}
    </div>
  );
}

export function SubjectExplorerSection(): ReactElement {
  return (
    <section
      aria-labelledby="subject-explorer-heading"
      className="relative bg-gradient-to-b from-[#140E2C] via-[#120D28] to-[#0E0A1F] py-20 text-[#F6F2FF] sm:py-24"
    >
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="max-w-2xl space-y-2">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.26em] text-fuchsia-300">
              Curriculum &amp; Practice Tracks
            </p>
            <h2
              id="subject-explorer-heading"
              className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl"
            >
              Explore What You Can Learn
            </h2>
          </div>
          <p className="max-w-md text-sm text-violet-100/80">
            Build programming fluency across core languages and problem-solving
            fundamentals.
          </p>
        </div>

        <SubjectGrid items={TOP_SUBJECTS} />
      </div>
    </section>
  );
}
