import { Badge, Input } from '@fun-code/ui';
import { Menu, PanelLeft, Search, X } from 'lucide-react';
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  type RealtimeConnectionStatus,
  useRealtime,
} from '../../contexts/RealtimeContext';
import { type ShellSessionOverride, UserMenu } from './UserMenu';

export interface TopNavProps {
  title?: string;
  subtitle?: string;
  tenantId?: string | null;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  mobileNavOpen: boolean;
  onOpenMobileNav: () => void;
  mobileDrawerId: string;
  mobileTriggerRef?: RefObject<HTMLButtonElement>;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  actions?: ReactNode;
  realtimeStatusOverride?: RealtimeConnectionStatus;
  sessionOverride?: ShellSessionOverride;
}

const REALTIME_BADGE_MAP: Record<
  RealtimeConnectionStatus,
  {
    label: string;
    variant: 'success' | 'warning' | 'danger' | 'indigo' | 'sky';
    dotClass: string;
  }
> = {
  ready: {
    label: 'Live',
    variant: 'success',
    dotClass: 'bg-fc-success',
  },
  connected: {
    label: 'Syncing',
    variant: 'sky',
    dotClass: 'bg-fc-sky',
  },
  connecting: {
    label: 'Connecting',
    variant: 'warning',
    dotClass: 'bg-fc-warning animate-pulse',
  },
  error: {
    label: 'Offline',
    variant: 'danger',
    dotClass: 'bg-fc-danger',
  },
  disconnected: {
    label: 'Standby',
    variant: 'indigo',
    dotClass: 'bg-slate-400',
  },
};

export function TopNav({
  title,
  subtitle,
  tenantId,
  sidebarOpen,
  onToggleSidebar,
  mobileNavOpen,
  onOpenMobileNav,
  mobileDrawerId,
  mobileTriggerRef,
  searchPlaceholder = 'Search problems, contests...',
  searchValue,
  onSearchChange,
  actions,
  realtimeStatusOverride,
  sessionOverride,
}: TopNavProps): ReactElement {
  const { status } = useRealtime();
  const effectiveStatus = realtimeStatusOverride ?? status;
  const realtimeMeta = REALTIME_BADGE_MAP[effectiveStatus];

  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const mobileSearchId = useId();
  const mobileSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!mobileSearchOpen) {
      return undefined;
    }

    mobileSearchInputRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileSearchOpen(false);
        mobileSearchTriggerRef.current?.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileSearchOpen]);

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-fc-border bg-fc-card/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            ref={mobileTriggerRef}
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open menu"
            aria-expanded={mobileNavOpen}
            aria-controls={mobileDrawerId}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-fc-border bg-fc-card text-fc-ink-secondary transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 lg:hidden"
          >
            <Menu aria-hidden="true" className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            aria-expanded={sidebarOpen}
            className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-fc-border bg-fc-card text-fc-ink-secondary transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 lg:inline-flex"
          >
            <PanelLeft aria-hidden="true" className="h-4 w-4" />
          </button>

          {title ? (
            <div className="min-w-0 shrink">
              <p className="truncate font-display text-sm font-bold leading-tight text-fc-ink sm:text-base">
                {title}
              </p>
              {subtitle ? (
                <p className="hidden truncate text-xs leading-tight text-fc-ink-muted sm:block">
                  {subtitle}
                </p>
              ) : null}
            </div>
          ) : null}

          {onSearchChange ? (
            <div className="hidden w-full max-w-xs flex-1 md:ml-4 md:block lg:max-w-sm">
              <Input
                type="search"
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                value={searchValue ?? ''}
                onChange={(event) => {
                  onSearchChange(event.target.value);
                }}
                leadingIcon={<Search className="h-4 w-4" />}
                className="py-1.5 text-xs"
              />
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          {onSearchChange ? (
            <button
              ref={mobileSearchTriggerRef}
              type="button"
              onClick={() => {
                setMobileSearchOpen((prev) => !prev);
              }}
              aria-label={mobileSearchOpen ? 'Close search' : 'Open search'}
              aria-expanded={mobileSearchOpen}
              aria-controls={mobileSearchId}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-fc-border bg-fc-card text-fc-ink-secondary transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 md:hidden"
            >
              {mobileSearchOpen ? (
                <X aria-hidden="true" className="h-4 w-4" />
              ) : (
                <Search aria-hidden="true" className="h-4 w-4" />
              )}
            </button>
          ) : null}

          {actions}

          {/* Compact realtime dot indicator for mobile (< sm) */}
          <span
            role="status"
            aria-label={`Realtime status: ${realtimeMeta.label}`}
            title={`Realtime connection: ${realtimeMeta.label}`}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-fc-border bg-fc-card sm:hidden"
          >
            <span
              aria-hidden="true"
              className={`h-2.5 w-2.5 rounded-full ${realtimeMeta.dotClass}`}
            />
          </span>

          {/* Full realtime pill for tablet & desktop (sm+) */}
          <Badge
            variant={realtimeMeta.variant}
            className="hidden sm:inline-flex"
            title={`Realtime connection: ${realtimeMeta.label}`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${realtimeMeta.dotClass}`}
            />
            <span>{realtimeMeta.label}</span>
          </Badge>

          <UserMenu tenantId={tenantId} sessionOverride={sessionOverride} />
        </div>
      </div>

      {onSearchChange && mobileSearchOpen ? (
        <div
          id={mobileSearchId}
          className="border-t border-fc-border bg-fc-card/95 px-4 py-2.5 md:hidden"
        >
          <div className="mx-auto max-w-7xl">
            <Input
              ref={mobileSearchInputRef}
              type="search"
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              value={searchValue ?? ''}
              onChange={(event) => {
                onSearchChange(event.target.value);
              }}
              leadingIcon={<Search className="h-4 w-4" />}
              trailingSlot={
                searchValue ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      onSearchChange('');
                      mobileSearchInputRef.current?.focus();
                    }}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fc-ink-muted hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
                  >
                    <X aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                ) : null
              }
              className="py-1.5 text-sm"
            />
          </div>
        </div>
      ) : null}
    </header>
  );
}
