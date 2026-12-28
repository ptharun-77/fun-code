import {
  AccountStatus,
  type Membership,
  Role,
  type User,
} from '@fun-code/contracts';
import {
  Award,
  BarChart3,
  BookOpen,
  Building2,
  Code2,
  GraduationCap,
  LayoutDashboard,
  type LucideIcon,
  Medal,
  Settings,
  ShieldCheck,
  Sparkles,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react';

export type NavRoleScope = 'global' | 'tenant' | 'any';

export interface NavItem {
  id: string;
  label: string;
  to: string;
  icon: LucideIcon;
  end?: boolean;
  badge?: string;
  allowedRoles?: readonly Role[];
  scope?: NavRoleScope;
}

export interface NavSection {
  id: string;
  label: string;
  items: readonly NavItem[];
}

export const DEFAULT_NAV_SECTIONS: readonly NavSection[] = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      {
        id: 'overview',
        label: 'Overview',
        to: '/dashboard',
        icon: LayoutDashboard,
        end: true,
      },
      {
        id: 'problems',
        label: 'Problems',
        to: '/problems',
        icon: Code2,
      },
      {
        id: 'assignments',
        label: 'Assignments',
        to: '/assignments',
        icon: BookOpen,
      },
      {
        id: 'contests',
        label: 'Contests',
        to: '/contests',
        icon: Trophy,
      },
      {
        id: 'leaderboard',
        label: 'Leaderboard',
        to: '/leaderboard',
        icon: Medal,
      },
      {
        id: 'ai-mentor',
        label: 'AI Mentor',
        to: '/ai-mentor',
        icon: Sparkles,
        badge: 'Beta',
      },
      {
        id: 'certificates',
        label: 'Certificates',
        to: '/certificates',
        icon: Award,
      },
    ],
  },
  {
    id: 'administration',
    label: 'Management',
    items: [
      {
        id: 'members',
        label: 'Cohort & Users',
        to: '/admin/users',
        icon: Users,
        scope: 'any',
        allowedRoles: [
          Role.SUPER_ADMIN,
          Role.PLATFORM_ADMIN,
          Role.COLLEGE_ADMIN,
          Role.COLLEGE_COORDINATOR,
          Role.MENTOR,
        ],
      },
      {
        id: 'analytics',
        label: 'Analytics',
        to: '/admin/analytics',
        icon: BarChart3,
        scope: 'any',
        allowedRoles: [
          Role.SUPER_ADMIN,
          Role.PLATFORM_ADMIN,
          Role.COLLEGE_ADMIN,
          Role.COLLEGE_COORDINATOR,
          Role.MENTOR,
          Role.CONTEST_MANAGER,
        ],
      },
      {
        id: 'roster-import',
        label: 'Roster Import',
        to: '/admin/rosterimport',
        icon: UserPlus,
        scope: 'any',
        allowedRoles: [
          Role.SUPER_ADMIN,
          Role.PLATFORM_ADMIN,
          Role.COLLEGE_ADMIN,
          Role.COLLEGE_COORDINATOR,
        ],
      },
      {
        id: 'mentor-dashboard',
        label: 'Mentor Dashboard',
        to: '/mentor/dashboard',
        icon: GraduationCap,
        scope: 'tenant',
        allowedRoles: [
          Role.COLLEGE_ADMIN,
          Role.COLLEGE_COORDINATOR,
          Role.MENTOR,
        ],
      },
      {
        id: 'tenants',
        label: 'Tenants',
        to: '/admin/tenants',
        icon: Building2,
        scope: 'global',
        allowedRoles: [Role.SUPER_ADMIN, Role.PLATFORM_ADMIN],
      },
      {
        id: 'audit-logs',
        label: 'Audit Logs',
        to: '/admin/audit-logs',
        icon: ShieldCheck,
        scope: 'any',
        allowedRoles: [
          Role.SUPER_ADMIN,
          Role.PLATFORM_ADMIN,
          Role.COLLEGE_ADMIN,
        ],
      },
      {
        id: 'settings',
        label: 'Settings',
        to: '/settings',
        icon: Settings,
      },
    ],
  },
];

function hasAuthorizedGlobalRole(
  user: User | null,
  allowedRoles: readonly Role[],
): boolean {
  return (
    user !== null &&
    user.status === AccountStatus.ACTIVE &&
    user.globalRole !== undefined &&
    allowedRoles.includes(user.globalRole)
  );
}

function hasAuthorizedTenantMembership(
  user: User | null,
  memberships: readonly Membership[],
  tenantId: string | null | undefined,
  allowedRoles: readonly Role[],
): boolean {
  if (
    !user ||
    user.status !== AccountStatus.ACTIVE ||
    !tenantId ||
    tenantId.trim().length === 0
  ) {
    return false;
  }

  return memberships.some(
    (membership) =>
      membership.tenantId === tenantId &&
      membership.userId === user.id &&
      membership.status === AccountStatus.ACTIVE &&
      allowedRoles.includes(membership.role),
  );
}

export function isNavItemVisible(
  item: NavItem,
  context: {
    user: User | null;
    memberships: readonly Membership[];
    tenantId?: string | null;
  },
): boolean {
  if (!item.allowedRoles || item.allowedRoles.length === 0) {
    return true;
  }

  const scope = item.scope ?? 'any';
  const resolvedTenantId =
    context.tenantId !== undefined
      ? context.tenantId
      : (context.user?.defaultTenantId ?? null);

  if (scope === 'global') {
    return hasAuthorizedGlobalRole(context.user, item.allowedRoles);
  }
  if (scope === 'tenant') {
    return hasAuthorizedTenantMembership(
      context.user,
      context.memberships,
      resolvedTenantId,
      item.allowedRoles,
    );
  }

  if (resolvedTenantId !== null && resolvedTenantId.trim().length > 0) {
    return hasAuthorizedTenantMembership(
      context.user,
      context.memberships,
      resolvedTenantId,
      item.allowedRoles,
    );
  }

  return hasAuthorizedGlobalRole(context.user, item.allowedRoles);
}

export function filterNavSections(
  sections: readonly NavSection[],
  context: {
    user: User | null;
    memberships: readonly Membership[];
    tenantId?: string | null;
  },
): NavSection[] {
  const filtered: NavSection[] = [];

  for (const section of sections) {
    const visibleItems = section.items.filter((item) =>
      isNavItemVisible(item, context),
    );
    if (visibleItems.length > 0) {
      filtered.push({
        ...section,
        items: visibleItems,
      });
    }
  }

  return filtered;
}

export function formatRoleLabel(role: Role): string {
  return role
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function resolveDisplayRole(
  user: User | null,
  memberships: readonly Membership[],
  tenantId?: string | null,
): Role | null {
  if (!user) {
    return null;
  }

  const targetTenantId =
    tenantId !== undefined ? tenantId : (user.defaultTenantId ?? null);

  if (targetTenantId) {
    const activeMembership = memberships.find(
      (membership) =>
        membership.tenantId === targetTenantId &&
        membership.userId === user.id &&
        membership.status === AccountStatus.ACTIVE,
    );
    if (activeMembership) {
      return activeMembership.role;
    }
  }

  return user.globalRole ?? null;
}
