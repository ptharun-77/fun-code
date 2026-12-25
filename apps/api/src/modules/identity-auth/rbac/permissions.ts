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
  CONTENT_TEST_SUITES_MANAGE = 'content:test_suites_manage',
  ACADEMICS_READ = 'academics:read',
  ACADEMICS_MANAGE = 'academics:manage',
  CONTEST_MANAGE = 'contest:manage',
  MENTOR_GUIDE = 'mentor:guide',
  SUBMISSIONS_CREATE = 'submissions:create',
  SUBMISSIONS_READ = 'submissions:read',
  RUNTIMES_READ = 'runtimes:read',
  RUNTIMES_MANAGE = 'runtimes:manage',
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
    Permission.CONTENT_CREATE,
    Permission.CONTENT_REVIEW,
    Permission.CONTENT_TEST_SUITES_MANAGE,
    Permission.ACADEMICS_READ,
    Permission.ACADEMICS_MANAGE,
    Permission.RUNTIMES_READ,
    Permission.RUNTIMES_MANAGE,
    Permission.SUBMISSIONS_READ,
  ],
  [Role.COLLEGE_ADMIN]: [
    Permission.TENANTS_READ,
    Permission.TENANTS_UPDATE,
    Permission.TENANTS_INVITE,
    Permission.TENANTS_USAGE_READ,
    Permission.AUDIT_LOGS_READ_TENANT,
    Permission.CONTENT_CREATE,
    Permission.CONTENT_REVIEW,
    Permission.CONTENT_TEST_SUITES_MANAGE,
    Permission.ACADEMICS_READ,
    Permission.ACADEMICS_MANAGE,
    Permission.CONTEST_MANAGE,
    Permission.MENTOR_GUIDE,
    Permission.SUBMISSIONS_CREATE,
    Permission.SUBMISSIONS_READ,
    Permission.RUNTIMES_READ,
  ],
  [Role.COLLEGE_COORDINATOR]: [
    Permission.TENANTS_READ,
    Permission.TENANTS_INVITE,
    Permission.TENANTS_USAGE_READ,
    Permission.CONTENT_CREATE,
    Permission.ACADEMICS_READ,
    Permission.ACADEMICS_MANAGE,
    Permission.CONTEST_MANAGE,
    Permission.MENTOR_GUIDE,
    Permission.SUBMISSIONS_READ,
    Permission.RUNTIMES_READ,
  ],
  [Role.MENTOR]: [
    Permission.TENANTS_READ,
    Permission.ACADEMICS_READ,
    Permission.MENTOR_GUIDE,
    Permission.CONTENT_CREATE,
    Permission.SUBMISSIONS_READ,
    Permission.RUNTIMES_READ,
  ],
  [Role.CONTENT_REVIEWER]: [
    Permission.TENANTS_READ,
    Permission.CONTENT_CREATE,
    Permission.CONTENT_REVIEW,
    Permission.CONTENT_TEST_SUITES_MANAGE,
    Permission.RUNTIMES_READ,
  ],
  [Role.CONTEST_MANAGER]: [
    Permission.TENANTS_READ,
    Permission.CONTEST_MANAGE,
    Permission.SUBMISSIONS_READ,
    Permission.RUNTIMES_READ,
  ],
  [Role.STUDENT]: [
    Permission.TENANTS_READ,
    Permission.ACADEMICS_READ,
    Permission.SUBMISSIONS_CREATE,
    Permission.SUBMISSIONS_READ,
    Permission.RUNTIMES_READ,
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
