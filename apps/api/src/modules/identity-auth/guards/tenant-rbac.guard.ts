import { AccountStatus, Role, TenantStatus } from '@fun-code/contracts';
import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FirestoreService } from '../../../common/firestore/firestore.service';
import type { AppRequest } from '../../../common/types/request-context';
import { AuditLogService } from '../../platform-ops/audit-log.service';
import {
  ALLOW_GLOBAL_ROLES_KEY,
  ALLOW_INACTIVE_TENANT_FOR_GLOBAL_KEY,
  IS_PUBLIC_KEY,
  PERMISSIONS_KEY,
  REQUIRE_TENANT_KEY,
  ROLES_KEY,
} from '../decorators/auth.decorators';
import { type Permission, roleHasPermissions } from '../rbac/permissions';

interface TenantDocData {
  status?: TenantStatus;
}

interface MembershipDocData {
  role?: Role;
  status?: AccountStatus;
}

@Injectable()
export class TenantRbacGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly firestore: FirestoreService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredRoles =
      this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    const requiredPermissions =
      this.reflector.getAllAndOverride<Permission[] | undefined>(
        PERMISSIONS_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? [];

    const requireTenant =
      this.reflector.getAllAndOverride<boolean | undefined>(
        REQUIRE_TENANT_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? false;

    const allowGlobalRoles =
      this.reflector.getAllAndOverride<Role[] | undefined>(
        ALLOW_GLOBAL_ROLES_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? [];

    const allowInactiveTenantForGlobalRoles =
      this.reflector.getAllAndOverride<boolean | undefined>(
        ALLOW_INACTIVE_TENANT_FOR_GLOBAL_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? false;

    if (
      requiredRoles.length === 0 &&
      requiredPermissions.length === 0 &&
      !requireTenant
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AppRequest>();
    const auth = request.auth;

    if (!auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authenticated user context is required',
      });
    }

    const rawParamTenantId = request.params['tenantId'];
    const paramTenantId =
      typeof rawParamTenantId === 'string'
        ? rawParamTenantId
        : Array.isArray(rawParamTenantId)
          ? rawParamTenantId[0]
          : undefined;
    const headerTenantId = request.header('x-tenant-id')?.trim();
    if (paramTenantId && headerTenantId && paramTenantId !== headerTenantId) {
      throw new ForbiddenException({
        code: 'TENANT_CONTEXT_MISMATCH',
        message: 'Route tenantId does not match x-tenant-id header',
      });
    }
    const tenantId = (paramTenantId ?? headerTenantId ?? '').trim();

    if (tenantId) {
      return this.authorizeTenantRequest(
        request,
        tenantId,
        requiredRoles,
        requiredPermissions,
        allowGlobalRoles,
        allowInactiveTenantForGlobalRoles,
      );
    }

    if (requireTenant) {
      throw new BadRequestException({
        code: 'TENANT_CONTEXT_REQUIRED',
        message: 'Tenant identifier is required for this endpoint',
      });
    }

    const globalRole = auth.globalRole;
    if (!globalRole) {
      throw new ForbiddenException({
        code: 'GLOBAL_ROLE_REQUIRED',
        message: 'Access denied without tenant context or global role',
      });
    }

    this.assertRoleAndPermissions(
      globalRole,
      requiredRoles,
      requiredPermissions,
    );

    return true;
  }

  private async authorizeTenantRequest(
    request: AppRequest,
    tenantId: string,
    requiredRoles: readonly Role[],
    requiredPermissions: readonly Permission[],
    allowGlobalRoles: readonly Role[],
    allowInactiveTenantForGlobalRoles: boolean,
  ): Promise<boolean> {
    const auth = request.auth;
    if (!auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authenticated user context is required',
      });
    }

    if (tenantId.includes('/')) {
      throw new BadRequestException({
        code: 'INVALID_TENANT_ID',
        message: 'Tenant identifier format is invalid',
      });
    }

    const tenantSnap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .get();

    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'TENANT_NOT_FOUND',
        message: `Tenant "${tenantId}" does not exist`,
      });
    }

    const tenantData = tenantSnap.data() as TenantDocData | undefined;
    const tenantStatus = tenantData?.status ?? TenantStatus.ACTIVE;

    const canGlobalManageInactive =
      allowInactiveTenantForGlobalRoles &&
      Boolean(auth.globalRole && allowGlobalRoles.includes(auth.globalRole));

    if (
      tenantStatus !== TenantStatus.ACTIVE &&
      auth.globalRole !== Role.SUPER_ADMIN &&
      !canGlobalManageInactive
    ) {
      throw new ForbiddenException({
        code: `TENANT_${tenantStatus}`,
        message: `Access blocked because tenant is ${tenantStatus}`,
      });
    }

    const membershipSnap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .collection('memberships')
      .doc(auth.uid)
      .get();

    let effectiveRole: Role;
    let isEmergencyAccess = false;
    let emergencyReason: string | undefined;

    if (membershipSnap.exists) {
      const membership = membershipSnap.data() as MembershipDocData | undefined;
      if (membership?.status !== AccountStatus.ACTIVE || !membership.role) {
        throw new ForbiddenException({
          code: 'MEMBERSHIP_INACTIVE',
          message: 'Active tenant membership is required',
        });
      }
      effectiveRole = membership.role;
    } else if (
      auth.globalRole &&
      allowGlobalRoles.includes(auth.globalRole)
    ) {
      effectiveRole = auth.globalRole;
    } else if (auth.globalRole === Role.SUPER_ADMIN) {
      const reason = request.header('x-emergency-access-reason')?.trim() ?? '';
      const rawTtl = Number(
        request.header('x-emergency-access-ttl-minutes') ?? '30',
      );
      await this.auditLogService.recordEmergencyAccess({
        tenantId,
        actorId: auth.uid,
        reason,
        ttlMinutes: rawTtl,
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
      });
      effectiveRole = Role.SUPER_ADMIN;
      isEmergencyAccess = true;
      emergencyReason = reason;
    } else {
      throw new ForbiddenException({
        code: 'TENANT_MEMBERSHIP_REQUIRED',
        message: 'User does not hold an active membership for this tenant',
      });
    }

    this.assertRoleAndPermissions(
      effectiveRole,
      requiredRoles,
      requiredPermissions,
    );

    request.tenantContext = {
      tenantId,
      role: effectiveRole,
      isEmergencyAccess,
      emergencyReason,
    };

    return true;
  }

  private assertRoleAndPermissions(
    role: Role,
    requiredRoles: readonly Role[],
    requiredPermissions: readonly Permission[],
  ): void {
    if (requiredRoles.length > 0 && !requiredRoles.includes(role)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_ROLE',
        message: 'Caller role is not authorized for this operation',
      });
    }

    if (!roleHasPermissions(role, requiredPermissions)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_PERMISSIONS',
        message: 'Caller lacks required permissions for this operation',
      });
    }
  }
}
