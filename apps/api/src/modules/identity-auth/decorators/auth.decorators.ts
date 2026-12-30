import type { Role } from '@fun-code/contracts';
import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type {
  AppRequest,
  VerifiedAuthContext,
  VerifiedTenantContext,
} from '../../../common/types/request-context';
import type { Permission } from '../rbac/permissions';

export const IS_PUBLIC_KEY = 'is_public_route';
export const OPTIONAL_AUTH_KEY = 'is_optional_auth_route';
export const ROLES_KEY = 'required_roles';
export const PERMISSIONS_KEY = 'required_permissions';
export const REQUIRE_TENANT_KEY = 'require_tenant_context';
export const ALLOW_GLOBAL_ROLES_KEY = 'allow_global_roles';
export const ALLOW_INACTIVE_TENANT_FOR_GLOBAL_KEY =
  'allow_inactive_tenant_for_global_roles';
export const ALLOW_UNPROVISIONED_AUTH_KEY = 'allow_unprovisioned_auth';

export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_PUBLIC_KEY, true);

export const OptionalAuth = (): MethodDecorator & ClassDecorator =>
  SetMetadata(OPTIONAL_AUTH_KEY, true);

export const RequireRoles = (
  ...roles: Role[]
): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);

export const RequirePermissions = (
  ...permissions: Permission[]
): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const RequireTenant = (): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRE_TENANT_KEY, true);

export const AllowGlobalRoles = (
  ...roles: Role[]
): MethodDecorator & ClassDecorator =>
  SetMetadata(ALLOW_GLOBAL_ROLES_KEY, roles);

export const AllowInactiveTenantForGlobalRoles = (): MethodDecorator &
  ClassDecorator => SetMetadata(ALLOW_INACTIVE_TENANT_FOR_GLOBAL_KEY, true);

export const AllowUnprovisionedAuth = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ALLOW_UNPROVISIONED_AUTH_KEY, true);

export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): VerifiedAuthContext | undefined => {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    return req.auth;
  },
);

export const CurrentTenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): VerifiedTenantContext | undefined => {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    return req.tenantContext;
  },
);
