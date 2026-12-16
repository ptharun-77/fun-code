import { Role } from '@fun-code/contracts';

export enum Permission {
  TENANTS_LIST = 'tenants:list',
  TENANTS_CREATE = 'tenants:create',
  TENANTS_READ = 'tenants:read',
  TENANTS_UPDATE = 'tenants:update',
  TENANTS_STATUS_MANAGE = 'tenants:status_manage',
  TENANTS_INVITE = 'tenants:invite',
  TENANTS_USAGE_READ = 'tenants:usage_read',
  AUDIT_LOGS_READ_TENANT = 'audit_logs:read_tenant',
  AUDIT_LOGS_READ_GLOBAL = 'audit_logs:read_global',
  USAGE_RECORD = 'usage:record',
  CONTENT_CREATE = 'content:create',
  CONTENT_REVIEW = 'content:review',
  CONTEST_MANAGE = 'contest:manage',
  MENTOR_GUIDE = 'mentor:guide',
  SUBMISSIONS_CREATE = 'submissions:create',
}

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  [Role.SUPER_ADMIN]: Object.values(Permission),
  [Role.PLATFORM_ADMIN]: [
    Permission.TENANTS_LIST,
    Permission.TENANTS_CREATE,
    Permission.TENANTS_READ,
    Permission.TENANTS_UPDATE,
    Permission.TENANTS_STATUS_MANAGE,
    Permission.TENANTS_INVITE,
    Permission.TENANTS_USAGE_READ,
    Permission.AUDIT_LOGS_READ_GLOBAL,
    Permission.AUDIT_LOGS_READ_TENANT,
    Permission.USAGE_RECORD,
  ],
  [Role.COLLEGE_ADMIN]: [
    Permission.TENANTS_READ,
    Permission.TENANTS_UPDATE,
    Permission.TENANTS_INVITE,
    Permission.TENANTS_USAGE_READ,
    Permission.AUDIT_LOGS_READ_TENANT,
    Permission.CONTENT_CREATE,
    Permission.CONTENT_REVIEW,
    Permission.CONTEST_MANAGE,
    Permission.MENTOR_GUIDE,
    Permission.SUBMISSIONS_CREATE,
  ],
  [Role.COLLEGE_COORDINATOR]: [
    Permission.TENANTS_READ,
    Permission.TENANTS_INVITE,
    Permission.TENANTS_USAGE_READ,
    Permission.CONTENT_CREATE,
    Permission.CONTEST_MANAGE,
    Permission.MENTOR_GUIDE,
  ],
  [Role.MENTOR]: [
    Permission.TENANTS_READ,
    Permission.MENTOR_GUIDE,
    Permission.CONTENT_CREATE,
  ],
  [Role.CONTENT_REVIEWER]: [
    Permission.TENANTS_READ,
    Permission.CONTENT_REVIEW,
  ],
  [Role.CONTEST_MANAGER]: [
    Permission.TENANTS_READ,
    Permission.CONTEST_MANAGE,
  ],
  [Role.STUDENT]: [
    Permission.TENANTS_READ,
    Permission.SUBMISSIONS_CREATE,
  ],
};

export function roleHasPermissions(
  role: Role,
  requiredPermissions: readonly Permission[],
): boolean {
  if (requiredPermissions.length === 0) {
    return true;
  }
  const granted = new Set(ROLE_PERMISSIONS[role]);
  return requiredPermissions.every((perm) => granted.has(perm));
}
