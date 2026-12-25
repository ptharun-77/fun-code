import { type ReactElement, type ReactNode, useEffect, useId, useMemo, useRef } from 'react';
import { Outlet } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import type { RealtimeConnectionStatus } from '../../contexts/RealtimeContext';
import { useAppStore } from '../../stores/useAppStore';
import {
  DEFAULT_NAV_SECTIONS,
  filterNavSections,
  type NavSection,
} from './navigationConfig';
import { MobileNavDrawer, Sidebar } from './Sidebar';
import { TopNav } from './TopNav';
import type { ShellSessionOverride } from './UserMenu';

export interface AppShellProps {
  children?: ReactNode;
  sections?: readonly NavSection[];
  tenantId?: string | null;
  topNavTitle?: string;
  topNavSubtitle?: string;
  topNavActions?: ReactNode;
  sidebarFooter?: ReactNode;
  brandHref?: string;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  realtimeStatusOverride?: RealtimeConnectionStatus;
  sessionOverride?: ShellSessionOverride;
}

export function AppShell({
  children,
  sections = DEFAULT_NAV_SECTIONS,
  tenantId,
  topNavTitle,
  topNavSubtitle,
  topNavActions,
  sidebarFooter,
  brandHref = '/',
  searchPlaceholder,
  searchValue,
  onSearchChange,
  realtimeStatusOverride,
  sessionOverride,
}: AppShellProps): ReactElement {
  const auth = useAuth();
  const sidebarOpen = useAppStore((state) => state.sidebarOpen);
  const mobileNavOpen = useAppStore((state) => state.mobileNavOpen);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const setMobileNavOpen = useAppStore((state) => state.setMobileNavOpen);
  const closeMobileNav = useAppStore((state) => state.closeMobileNav);

  const mobileDrawerId = useId();
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const contentContainerRef = useRef<HTMLDivElement>(null);

  const effectiveUser =
    sessionOverride !== undefined ? sessionOverride.user : auth.user;
  const effectiveMemberships =
    sessionOverride?.memberships ?? auth.memberships;

  const visibleSections = useMemo(
    () =>
      filterNavSections(sections, {
        user: effectiveUser,
        memberships: effectiveMemberships,
        tenantId,
      }),
    [sections, effectiveUser, effectiveMemberships, tenantId],
  );

  useEffect(() => {
    const el = contentContainerRef.current;
    if (!el) {
      return;
    }
    el.inert = mobileNavOpen;
  }, [mobileNavOpen]);

  return (
    <div className="min-h-screen bg-fc-canvas text-fc-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-fc-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-fc-elevated"
      >
        Skip to main content
      </a>

      <div ref={contentContainerRef} className="flex min-h-screen">
        <Sidebar
          sections={visibleSections}
          collapsed={!sidebarOpen}
          onToggleCollapse={toggleSidebar}
          brandHref={brandHref}
          footerSlot={sidebarFooter}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <TopNav
            title={topNavTitle}
            subtitle={topNavSubtitle}
            tenantId={tenantId}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            mobileNavOpen={mobileNavOpen}
            onOpenMobileNav={() => {
              setMobileNavOpen(true);
            }}
            mobileDrawerId={mobileDrawerId}
            mobileTriggerRef={mobileTriggerRef}
            searchPlaceholder={searchPlaceholder}
            searchValue={searchValue}
            onSearchChange={onSearchChange}
            actions={topNavActions}
            realtimeStatusOverride={realtimeStatusOverride}
            sessionOverride={sessionOverride}
          />

          <main
            id="main-content"
            tabIndex={-1}
            className="flex-1 px-4 py-6 sm:px-6 lg:px-8 focus:outline-none"
          >
            <div className="mx-auto w-full max-w-7xl">
              {children ?? <Outlet />}
            </div>
          </main>
        </div>
      </div>

      <MobileNavDrawer
        sections={visibleSections}
        open={mobileNavOpen}
        onClose={closeMobileNav}
        drawerId={mobileDrawerId}
        brandHref={brandHref}
        footerSlot={sidebarFooter}
        returnFocusRef={mobileTriggerRef}
      />
    </div>
  );
}
