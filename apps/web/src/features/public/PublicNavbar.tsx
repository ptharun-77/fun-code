import { AccountStatus } from '@fun-code/contracts';
import { Button } from '@fun-code/ui';
import { Code2, Menu, X } from 'lucide-react';
import { type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

export interface PublicNavLink {
  label: string;
  href: string;
}

const PUBLIC_NAV_LINKS: readonly PublicNavLink[] = [
  { label: 'Features', href: '#features' },
  { label: 'Workflow', href: '#workflow' },
  { label: 'Institutions', href: '#institutions' },
];

export function PublicNavbar(): ReactElement {
  const { firebaseUser, user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const mobileMenuId = useId();
  const containerRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = (): void => {
      setScrolled(window.scrollY > 40);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const isAuthenticated =
    firebaseUser !== null &&
    user !== null &&
    user.status === AccountStatus.ACTIVE;

  useEffect(() => {
    if (!mobileOpen) {
      return undefined;
    }

    const handlePointerDown = (event: PointerEvent): void => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setMobileOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileOpen]);

  return (
    <header
      ref={containerRef}
      className={`fixed inset-x-0 top-0 z-50 text-white transition-colors duration-500 ${
        scrolled || mobileOpen
          ? 'border-b border-white/10 bg-[#0E0A1F]/85 backdrop-blur-md'
          : 'border-b border-transparent bg-transparent'
      }`}
    >
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          to="/"
          className="flex items-center gap-2.5 rounded-xl py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-sm">
            <Code2 aria-hidden="true" className="h-5 w-5" />
          </span>
          <div className="leading-none">
            <span className="block font-display text-lg font-extrabold tracking-tight text-white">
              FUN CODE
            </span>
            <span className="hidden text-[10px] font-semibold uppercase tracking-wider text-violet-200/80 sm:block">
              Astral Coding Universe
            </span>
          </div>
        </Link>

        <nav aria-label="Public" className="hidden items-center gap-8 md:flex">
          {PUBLIC_NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="relative rounded-md px-1 py-0.5 font-mono text-xs uppercase tracking-widest text-violet-100/85 transition-colors hover:text-white after:absolute after:-bottom-1 after:left-0 after:h-px after:w-0 after:bg-fuchsia-300 after:transition-all after:duration-300 hover:after:w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 md:flex">
          {isAuthenticated ? (
            <Link to="/dashboard">
              <Button
                size="sm"
                className="bg-violet-600 hover:bg-violet-500 text-white"
              >
                Open Workspace
              </Button>
            </Link>
          ) : (
            <>
              <Link to="/login">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-violet-100 hover:bg-white/10 hover:text-white"
                >
                  Login
                </Button>
              </Link>
              <Link to="/signup">
                <Button
                  size="sm"
                  className="bg-violet-600 hover:bg-violet-500 text-white"
                >
                  Get Started
                </Button>
              </Link>
            </>
          )}
        </div>

        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            setMobileOpen((prev) => !prev);
          }}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          aria-controls={mobileMenuId}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-violet-100 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 md:hidden"
        >
          {mobileOpen ? (
            <X aria-hidden="true" className="h-5 w-5" />
          ) : (
            <Menu aria-hidden="true" className="h-5 w-5" />
          )}
        </button>
      </div>

      {mobileOpen ? (
        <div
          id={mobileMenuId}
          className="border-t border-white/10 bg-[#171033] px-4 py-4 shadow-fc-elevated md:hidden"
        >
          <nav aria-label="Mobile public" className="flex flex-col gap-1">
            {PUBLIC_NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => {
                  setMobileOpen(false);
                }}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-violet-100/90 transition-colors hover:bg-white/10 hover:text-white"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="mt-4 flex flex-col gap-2 border-t border-white/10 pt-4">
            {isAuthenticated ? (
              <Link
                to="/dashboard"
                onClick={() => {
                  setMobileOpen(false);
                }}
              >
                <Button className="w-full bg-violet-600 hover:bg-violet-500 text-white">
                  Open Workspace
                </Button>
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  onClick={() => {
                    setMobileOpen(false);
                  }}
                >
                  <Button
                    variant="secondary"
                    className="w-full border-white/15 bg-white/10 text-white hover:bg-white/15"
                  >
                    Login
                  </Button>
                </Link>
                <Link
                  to="/signup"
                  onClick={() => {
                    setMobileOpen(false);
                  }}
                >
                  <Button className="w-full bg-violet-600 hover:bg-violet-500 text-white">
                    Get Started
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>
      ) : null}
    </header>
  );
}
