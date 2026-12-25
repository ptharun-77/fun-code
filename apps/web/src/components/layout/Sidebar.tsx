import { Badge } from '@fun-code/ui';
import { Code2, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link, NavLink } from 'react-router-dom';
import type { NavSection } from './navigationConfig';

export interface SidebarProps {
  sections: readonly NavSection[];
  collapsed: boolean;
  onToggleCollapse: () => void;
  brandHref?: string;
  footerSlot?: ReactNode;
}

export interface MobileNavDrawerProps {
  sections: readonly NavSection[];
  open: boolean;
  onClose: () => void;
  drawerId: string;
  brandHref?: string;
  footerSlot?: ReactNode;
  returnFocusRef?: RefObject<HTMLButtonElement>;
}

interface SidebarNavContentProps {
  sections: readonly NavSection[];
  collapsed: boolean;
  onItemClick?: () => void;
  footerSlot?: ReactNode;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const DRAWER_TRANSITION_MS = 200;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function SidebarNavContent({
  sections,
  collapsed,
  onItemClick,
  footerSlot,
}: SidebarNavContentProps): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto px-3 py-4">
      <nav aria-label="Primary" className="space-y-6">
        {sections.map((section) => (
          <div key={section.id} className="space-y-1.5">
            {!collapsed ? (
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted">
                {section.label}
              </p>
            ) : (
              <div
                aria-hidden="true"
                className="mx-3 my-2 h-px bg-fc-border"
              />
            )}
            <ul className="space-y-1">
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onItemClick}
                      aria-label={collapsed ? item.label : undefined}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        [
                          'group relative flex min-h-[42px] items-center rounded-xl text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-fc-card',
                          collapsed
                            ? 'justify-center px-2.5 py-2'
                            : 'gap-3 px-3 py-2',
                          isActive
                            ? 'bg-fc-primary-soft font-semibold text-fc-primary shadow-sm'
                            : 'font-medium text-fc-ink-secondary hover:bg-fc-surface-hover hover:text-fc-ink',
                        ].join(' ')
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive ? (
                            <span
                              aria-hidden="true"
                              className={`absolute top-2.5 bottom-2.5 w-1 bg-fc-primary ${
                                collapsed
                                  ? 'left-0.5 rounded-full'
                                  : 'left-0 rounded-r-full'
                              }`}
                            />
                          ) : null}
                          <Icon
                            aria-hidden="true"
                            className={`h-[18px] w-[18px] shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                              isActive
                                ? 'text-fc-primary'
                                : 'text-fc-ink-muted group-hover:text-fc-ink'
                            }`}
                          />
                          {!collapsed ? (
                            <span className="min-w-0 flex-1 truncate">
                              {item.label}
                            </span>
                          ) : null}
                          {!collapsed && item.badge ? (
                            <Badge variant="indigo" className="shrink-0">
                              {item.badge}
                            </Badge>
                          ) : null}
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {footerSlot && !collapsed ? (
        <div className="mt-6 border-t border-fc-border pt-4">{footerSlot}</div>
      ) : null}
    </div>
  );
}

export function Sidebar({
  sections,
  collapsed,
  onToggleCollapse,
  brandHref = '/',
  footerSlot,
}: SidebarProps): ReactElement {
  return (
    <aside
      aria-label="Workspace sidebar"
      className={`hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:shrink-0 lg:flex-col border-r border-fc-border bg-fc-card transition-[width] duration-200 ease-out motion-reduce:transition-none ${
        collapsed ? 'lg:w-[76px]' : 'lg:w-[260px]'
      }`}
    >
      <div
        className={`flex h-16 shrink-0 items-center border-b border-fc-border px-4 ${
          collapsed ? 'justify-center' : 'justify-between gap-2'
        }`}
      >
        <Link
          to={brandHref}
          aria-label={collapsed ? 'FUN CODE home' : undefined}
          className="flex min-w-0 items-center gap-2.5 rounded-xl py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
        >
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fc-primary to-fc-violet text-white shadow-sm">
            <Code2 aria-hidden="true" className="h-5 w-5" />
          </span>
          {!collapsed ? (
            <div className="min-w-0">
              <span className="block truncate font-display text-base font-extrabold tracking-tight text-fc-ink">
                FUN CODE
              </span>
              <span className="block truncate text-[11px] font-medium text-fc-ink-muted">
                Astral Workspace
              </span>
            </div>
          ) : null}
        </Link>

        {!collapsed ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            aria-expanded={true}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fc-ink-muted transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            <PanelLeftClose aria-hidden="true" className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <SidebarNavContent
        sections={sections}
        collapsed={collapsed}
        footerSlot={footerSlot}
      />

      {collapsed ? (
        <div className="flex justify-center border-t border-fc-border p-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            aria-expanded={false}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-fc-ink-muted transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            <PanelLeftOpen aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      ) : null}
    </aside>
  );
}

export function MobileNavDrawer({
  sections,
  open,
  onClose,
  drawerId,
  brandHref = '/',
  footerSlot,
  returnFocusRef,
}: MobileNavDrawerProps): ReactElement | null {
  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(open);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);

  // Sync mount/unmount lifecycle with enter/exit CSS transitions
  useEffect(() => {
    if (open) {
      setRendered(true);
      if (prefersReducedMotion()) {
        setEntered(true);
        return undefined;
      }

      const frameId = requestAnimationFrame(() => {
        setEntered(true);
      });
      return () => {
        cancelAnimationFrame(frameId);
      };
    }

    setEntered(false);
    if (!rendered) {
      return undefined;
    }

    const delayMs = prefersReducedMotion() ? 0 : DRAWER_TRANSITION_MS;
    const timer = setTimeout(() => {
      setRendered(false);
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [open, rendered]);

  // Lock background body scroll while drawer is open and restore on close/unmount
  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  // Manage focus movement, restoration, Escape, and Tab/Shift+Tab trapping
  useEffect(() => {
    if (open && rendered) {
      if (!wasOpenRef.current) {
        wasOpenRef.current = true;
        closeButtonRef.current?.focus();
      }

      const handleKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }

        if (event.key !== 'Tab') {
          return;
        }

        const panel = drawerPanelRef.current;
        if (!panel) {
          return;
        }

        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.getAttribute('aria-hidden') !== 'true');

        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) {
          return;
        }

        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !panel.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !panel.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      };

      document.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('keydown', handleKeyDown);
      };
    }

    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      queueMicrotask(() => {
        returnFocusRef?.current?.focus();
      });
    }

    return undefined;
  }, [open, rendered, onClose, returnFocusRef]);

  if (!rendered) {
    return null;
  }

  return (
    <div
      id={drawerId}
      role={open ? 'dialog' : undefined}
      aria-modal={open ? 'true' : undefined}
      aria-hidden={!open || undefined}
      aria-label="Navigation"
      className="fixed inset-0 z-50 flex lg:hidden"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 bg-slate-950/35 backdrop-blur-[2px] transition-opacity duration-200 ease-out motion-reduce:transition-none ${
          entered ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        ref={drawerPanelRef}
        className={`relative z-10 flex h-full max-h-screen w-[min(280px,82vw)] flex-col border-r border-fc-border bg-fc-card shadow-fc-elevated transition-transform duration-200 ease-out motion-reduce:transition-none ${
          entered ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-fc-border px-4">
          <Link
            to={brandHref}
            onClick={onClose}
            className="flex min-w-0 items-center gap-2.5 rounded-xl py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fc-primary to-fc-violet text-white shadow-sm">
              <Code2 aria-hidden="true" className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <span className="block truncate font-display text-base font-extrabold tracking-tight text-fc-ink">
                FUN CODE
              </span>
              <span className="block truncate text-[11px] font-medium text-fc-ink-muted">
                Astral Workspace
              </span>
            </div>
          </Link>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-fc-ink-muted transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        <SidebarNavContent
          sections={sections}
          collapsed={false}
          onItemClick={onClose}
          footerSlot={footerSlot}
        />
      </div>
    </div>
  );
}
