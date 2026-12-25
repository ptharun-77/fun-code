import type { Membership, User } from '@fun-code/contracts';
import { Avatar, Badge } from '@fun-code/ui';
import { ChevronDown, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { formatRoleLabel, resolveDisplayRole } from './navigationConfig';

export interface ShellSessionOverride {
  user: User | null;
  memberships?: readonly Membership[];
  avatarUrl?: string | null;
  onRefreshProfile?: () => Promise<void>;
  onSignOut?: () => Promise<void>;
}

export interface UserMenuProps {
  tenantId?: string | null;
  sessionOverride?: ShellSessionOverride;
}

export function UserMenu({
  tenantId,
  sessionOverride,
}: UserMenuProps): ReactElement {
  const auth = useAuth();
  const { error: toastError, success: toastSuccess } = useToast();
  const [open, setOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<'refresh' | 'signout' | null>(
    null,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const effectiveUser =
    sessionOverride !== undefined ? sessionOverride.user : auth.user;
  const effectiveMemberships =
    sessionOverride?.memberships ?? auth.memberships;

  const displayName =
    effectiveUser?.displayName ||
    auth.firebaseUser?.displayName ||
    auth.firebaseUser?.email ||
    'Guest User';
  const email = effectiveUser?.email || auth.firebaseUser?.email || '';
  const avatarSrc =
    sessionOverride?.avatarUrl ??
    effectiveUser?.avatarUrl ??
    auth.firebaseUser?.photoURL;
  const activeRole = resolveDisplayRole(
    effectiveUser,
    effectiveMemberships,
    tenantId,
  );
  const roleLabel = activeRole ? formatRoleLabel(activeRole) : 'Member';

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handlePointerDown = (event: PointerEvent): void => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleRefreshProfile = async (): Promise<void> => {
    setBusyAction('refresh');
    try {
      if (sessionOverride?.onRefreshProfile) {
        await sessionOverride.onRefreshProfile();
      } else {
        await auth.refreshProfile();
      }
      toastSuccess('Profile synced', 'Your account permissions are up to date.');
      setOpen(false);
      triggerRef.current?.focus();
    } catch (err: unknown) {
      toastError(
        'Sync failed',
        err instanceof Error ? err.message : 'Unable to refresh profile.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSignOut = async (): Promise<void> => {
    setBusyAction('signout');
    try {
      if (sessionOverride?.onSignOut) {
        await sessionOverride.onSignOut();
      } else {
        await auth.signOut();
      }
      setOpen(false);
    } catch (err: unknown) {
      toastError(
        'Sign out failed',
        err instanceof Error ? err.message : 'Unable to sign out right now.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Account menu for ${displayName}`}
        onClick={() => {
          setOpen((prev) => !prev);
        }}
        className="flex min-h-[40px] items-center gap-2.5 rounded-xl border border-fc-border bg-fc-card px-2 py-1.5 text-left transition-all duration-150 hover:border-fc-primary/35 hover:bg-fc-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
      >
        <Avatar
          name={displayName}
          src={avatarSrc}
          size="sm"
          status={effectiveUser ? 'online' : 'offline'}
        />
        <div className="hidden min-w-0 sm:block">
          <p className="max-w-[140px] truncate text-xs font-semibold text-fc-ink">
            {displayName}
          </p>
          <p className="max-w-[140px] truncate text-[11px] text-fc-ink-muted">
            {roleLabel}
          </p>
        </div>
        <ChevronDown
          aria-hidden="true"
          className={`h-4 w-4 text-fc-ink-muted transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open ? (
        <div
          id={menuId}
          className="absolute right-0 z-40 mt-2 w-[min(16rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] origin-top-right rounded-2xl border border-fc-border bg-fc-card p-2 shadow-fc-elevated"
        >
          <div className="border-b border-fc-border px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-sm font-semibold text-fc-ink">
                {displayName}
              </p>
              <Badge variant="indigo" className="shrink-0">
                {roleLabel}
              </Badge>
            </div>
            {email ? (
              <p className="mt-0.5 truncate text-xs text-fc-ink-muted">
                {email}
              </p>
            ) : null}
            {effectiveUser?.defaultTenantId ? (
              <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-fc-ink-secondary">
                <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-fc-primary" />
                <span className="truncate">
                  Tenant: {effectiveUser.defaultTenantId}
                </span>
              </p>
            ) : null}
          </div>

          <div className="mt-1.5 space-y-1">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                void handleRefreshProfile();
              }}
              className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-fc-ink-secondary transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 disabled:opacity-50"
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-4 w-4 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
              />
              <span>Refresh profile</span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                void handleSignOut();
              }}
              className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-fc-danger transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-danger/40 disabled:opacity-50"
            >
              <LogOut aria-hidden="true" className="h-4 w-4" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
