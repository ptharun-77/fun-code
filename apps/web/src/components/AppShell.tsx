import { Role } from '@fun-code/contracts';
import { Badge, Button } from '@fun-code/ui';
import {
  Building2,
  ClipboardList,
  Code2,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Users,
  X,
} from 'lucide-react';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  getActiveMemberships,
  isGlobalAdminRole,
  resolveActiveTenantId,
} from '../lib/apiClient';
import { useAppStore } from '../stores/useAppStore';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  visible: boolean;
}

export interface AppShellProps {
  title: string;
  subtitle?: string;
  activeTenantId?: string | null;
  onTenantChange?: (tenantId: string) => void;
  availableTenants?: ReadonlyArray<{ id: string; name: string }>;
  headerActions?: ReactNode;
  children: ReactNode;
}

export function AppShell({
  title,
  subtitle,
  activeTenantId,
  onTenantChange,
  availableTenants,
  headerActions,
  children,
}: AppShellProps): ReactElement {
  const { user, memberships, signOut } = useAuth();
  const { sidebarOpen, toggleSidebar } = useAppStore();
  const navigate = useNavigate();

  const globalAdmin = isGlobalAdminRole(user);
  const activeMemberships = getActiveMemberships(user, memberships);
  const resolvedTenantId = resolveActiveTenantId(
    user,
    memberships,
    activeTenantId,
  );
  const activeMembership = activeMemberships.find(
    (m) => m.tenantId === resolvedTenantId,
  );
  const effectiveRole = globalAdmin
    ? user?.globalRole ?? Role.PLATFORM_ADMIN
    : activeMembership?.role ?? Role.STUDENT;

  const isAdminRole =
    globalAdmin ||
    activeMembership?.role === Role.COLLEGE_ADMIN ||
    activeMembership?.role === Role.COLLEGE_COORDINATOR;
  const isMentorRole =
    activeMembership?.role === Role.MENTOR ||
    activeMembership?.role === Role.COLLEGE_ADMIN ||
    activeMembership?.role === Role.COLLEGE_COORDINATOR;

  const navItems: NavItem[] = [
    {
      to: '/admin/dashboard',
      label: 'Analytics Dashboard',
      icon: LayoutDashboard,
      visible: isAdminRole,
    },
    {
      to: '/mentor/dashboard',
      label: 'Mentor Interventions',
      icon: Users,
      visible: isMentorRole,
    },
    {
      to: '/admin/rosterimport',
      label: 'Roster CSV Import',
      icon: FileSpreadsheet,
      visible: isAdminRole,
    },
    {
      to: '/admin/tenants',
      label: 'Tenant Management',
      icon: Building2,
      visible: globalAdmin,
    },
    {
      to: '/admin/audit-logs',
      label: 'Audit Logs',
      icon: ClipboardList,
      visible:
        globalAdmin || activeMembership?.role === Role.COLLEGE_ADMIN,
    },
  ].filter((item) => item.visible);

  const tenantOptions =
    availableTenants && availableTenants.length > 0
      ? availableTenants
      : activeMemberships.map((m) => ({
          id: m.tenantId,
          name: m.tenantId,
        }));

  return (
    <div className="min-h-screen bg-fc-canvas text-slate-900 flex">
      {sidebarOpen && (
        <aside className="w-64 shrink-0 border-r border-fc-border bg-fc-card flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between px-5 py-4 border-b border-fc-border">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-fc-primary text-white shadow-sm">
                  <Code2 className="h-5 w-5" />
                </span>
                <div>
                  <span className="font-display text-base font-bold tracking-tight text-slate-900">
                    FUN CODE
                  </span>
                  <p className="text-[11px] font-medium text-slate-500">
                    Intelligence Console
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Collapse navigation"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-fc-primary-soft hover:text-fc-primary lg:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav aria-label="Main navigation" className="p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-fc-primary text-white shadow-sm'
                          : 'text-slate-600 hover:bg-fc-primary-soft hover:text-fc-primary'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          <div className="p-4 border-t border-fc-border space-y-3">
            <div className="rounded-xl bg-fc-canvas border border-fc-border p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 truncate">
                  {user?.displayName ?? 'Operator'}
                </span>
                <Badge variant="indigo">{effectiveRole}</Badge>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {user?.email ?? ''}
              </p>
              {resolvedTenantId && (
                <p className="text-[11px] font-mono text-fc-primary truncate">
                  tenant: {resolvedTenantId}
                </p>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start text-slate-600"
              onClick={() => {
                void signOut().then(() => {
                  navigate('/login', { replace: true });
                });
              }}
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </Button>
          </div>
        </aside>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-fc-card/90 backdrop-blur border-b border-fc-border px-6 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Toggle navigation"
                className="rounded-xl border border-fc-border bg-white p-2 text-slate-600 hover:bg-fc-primary-soft hover:text-fc-primary"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="font-display text-lg font-bold text-slate-900 truncate">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-xs text-slate-500 truncate">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {tenantOptions.length > 0 && onTenantChange && (
                <label className="inline-flex items-center gap-2 rounded-xl border border-fc-border bg-white px-3 py-1.5 text-xs text-slate-600">
                  <span className="font-medium text-slate-500">Scope:</span>
                  <select
                    aria-label="Select active tenant"
                    value={resolvedTenantId ?? ''}
                    onChange={(e) => {
                      onTenantChange(e.target.value);
                    }}
                    className="bg-transparent font-semibold text-slate-900 focus:outline-none"
                  >
                    {tenantOptions.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {headerActions}
            </div>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}
