import { Code2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

export function PublicFooter(): ReactElement {
  return (
    <footer className="border-t border-white/10 bg-[#0E0A1F] text-violet-100">
      <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-3 sm:col-span-2 lg:col-span-1">
            <Link
              to="/"
              className="inline-flex items-center gap-2.5 rounded-xl py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-sm">
                <Code2 aria-hidden="true" className="h-4 w-4" />
              </span>
              <span className="font-display text-base font-bold tracking-tight text-white">
                FUN CODE
              </span>
            </Link>
            <p className="max-w-xs text-xs leading-relaxed text-violet-200/75">
              Multi-tenant EdTech coding platform built for real-time judging,
              structured coursework, and guided AI mentorship.
            </p>
            <p className="font-display text-[11px] font-bold uppercase tracking-wider text-violet-300">
              Code. Compete. Improve. Get Hired.
            </p>
          </div>

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-300/80">
              Platform
            </p>
            <ul className="space-y-2 text-sm text-violet-100/85">
              <li>
                <a
                  href="#features"
                  className="transition-colors hover:text-white"
                >
                  Practice &amp; Judging
                </a>
              </li>
              <li>
                <a
                  href="#workflow"
                  className="transition-colors hover:text-white"
                >
                  Learning Workflow
                </a>
              </li>
              <li>
                <a
                  href="#institutions"
                  className="transition-colors hover:text-white"
                >
                  For Institutions
                </a>
              </li>
            </ul>
          </div>

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-300/80">
              Account
            </p>
            <ul className="space-y-2 text-sm text-violet-100/85">
              <li>
                <Link
                  to="/login"
                  className="transition-colors hover:text-white"
                >
                  Login
                </Link>
              </li>
              <li>
                <Link
                  to="/signup"
                  className="transition-colors hover:text-white"
                >
                  Get Started
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-300/80">
              Supported Languages
            </p>
            <p className="font-mono text-xs leading-relaxed text-violet-200/85">
              Python · TypeScript · JavaScript · C++ · Java
            </p>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-white/10 pt-6 text-xs text-violet-300/70 sm:flex-row sm:items-center">
          <p>&copy; {new Date().getFullYear()} FUN CODE. All rights reserved.</p>
          <p>Sandboxed execution &amp; tenant-isolated academic workspaces.</p>
        </div>
      </div>
    </footer>
  );
}
