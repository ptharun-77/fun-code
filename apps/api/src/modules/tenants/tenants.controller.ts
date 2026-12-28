import {
  type CursorPaginationResult,
  Role,
  type Tenant,
} from '@fun-code/contracts';
import {
  createTenantInvitationSchema,
  createTenantSchema,
  cursorPaginationQuerySchema,
  updateTenantSchema,
  updateTenantStatusSchema,
  type CreateTenantInput,
  type CreateTenantInvitationInput,
  type CursorPaginationQueryInput,
  type UpdateTenantInput,
  type UpdateTenantStatusInput,
} from '@fun-code/validation';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Idempotent } from '../../common/interceptors/idempotency.interceptor';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  AllowGlobalRoles,
  AllowInactiveTenantForGlobalRoles,
  RequirePermissions,
  RequireRoles,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import type { TenantQuotaSnapshot } from './tenant-quota.service';
import {
  type InvitationCreatedResult,
  TenantsService,
} from './tenants.service';

@ApiTags('tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsController {
  constructor(
    @Inject(TenantsService) private readonly tenantsService: TenantsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List tenants accessible to the authenticated caller' })
  @ApiOkResponse({ description: 'Cursor-paginated tenants list' })
  async listTenants(
    @Req() request: AppRequest,
    @Query(new ZodValidationPipe(cursorPaginationQuerySchema))
    query: CursorPaginationQueryInput,
  ): Promise<CursorPaginationResult<Tenant>> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    return this.tenantsService.listTenants(request.auth, query);
  }

  @Post()
  @Idempotent()
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequirePermissions(Permission.TENANTS_CREATE)
  @ApiOperation({ summary: 'Create a new SaaS tenant' })
  @ApiOkResponse({ description: 'Tenant created' })
  async createTenant(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createTenantSchema)) body: CreateTenantInput,
  ): Promise<Tenant> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    if (
      request.auth.globalRole !== Role.SUPER_ADMIN &&
      request.auth.globalRole !== Role.PLATFORM_ADMIN
    ) {
      throw new ForbiddenException({
        code: 'GLOBAL_ADMIN_REQUIRED',
        message: 'Only verified Super or Platform Admins can create tenants',
      });
    }
    return this.tenantsService.createTenant(request.auth, body, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
    });
  }

  @Get(':tenantId')
  @RequirePermissions(Permission.TENANTS_READ)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @AllowInactiveTenantForGlobalRoles()
  @ApiOperation({ summary: 'Get tenant details by ID' })
  @ApiOkResponse({ description: 'Tenant details' })
  async getTenant(@Param('tenantId') tenantId: string): Promise<Tenant> {
    return this.tenantsService.getTenantById(tenantId);
  }

  @Patch(':tenantId')
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN, Role.COLLEGE_ADMIN)
  @RequirePermissions(Permission.TENANTS_UPDATE)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @AllowInactiveTenantForGlobalRoles()
  @ApiOperation({ summary: 'Update tenant metadata or plan' })
  @ApiOkResponse({ description: 'Tenant updated' })
  async updateTenant(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(updateTenantSchema)) body: UpdateTenantInput,
  ): Promise<Tenant> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    const actorRole = request.tenantContext?.role ?? request.auth.globalRole;
    if (!actorRole) {
      throw new ForbiddenException({
        code: 'ROLE_REQUIRED',
        message: 'An authorized role is required to update a tenant',
      });
    }
    return this.tenantsService.updateTenant(
      tenantId,
      request.auth.uid,
      actorRole,
      body,
      {
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
      },
    );
  }

  @Post(':tenantId/status')
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequirePermissions(Permission.TENANTS_STATUS_MANAGE)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @AllowInactiveTenantForGlobalRoles()
  @ApiOperation({
    summary: 'Activate, suspend, archive, or restore a tenant',
  })
  @ApiOkResponse({ description: 'Tenant status updated' })
  async updateTenantStatus(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(updateTenantStatusSchema))
    body: UpdateTenantStatusInput,
  ): Promise<Tenant> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    if (
      request.auth.globalRole !== Role.SUPER_ADMIN &&
      request.auth.globalRole !== Role.PLATFORM_ADMIN
    ) {
      throw new ForbiddenException({
        code: 'GLOBAL_ADMIN_REQUIRED',
        message:
          'Only verified Super or Platform Admins can modify tenant lifecycle status',
      });
    }
    const actorId = request.auth.uid;
    const actorRole = request.auth.globalRole;
    return this.tenantsService.updateTenantStatus(
      tenantId,
      actorId,
      actorRole,
      body,
      {
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
      },
    );
  }

  @Post(':tenantId/invitations')
  @Idempotent()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @RequirePermissions(Permission.TENANTS_INVITE)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @ApiOperation({ summary: 'Invite a member into a tenant' })
  @ApiOkResponse({ description: 'Tenant invitation created' })
  async inviteMember(
    @Req() request: AppRequest,
    @Param('tenantId') tenantId: string,
    @Body(new ZodValidationPipe(createTenantInvitationSchema))
    body: CreateTenantInvitationInput,
  ): Promise<InvitationCreatedResult> {
    const actorId = request.auth?.uid ?? 'unknown';
    const actorRole =
      request.tenantContext?.role ?? request.auth?.globalRole ?? Role.COLLEGE_ADMIN;
    return this.tenantsService.inviteMember(
      tenantId,
      actorId,
      actorRole,
      body,
      {
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
      },
    );
  }

  @Get(':tenantId/usage')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @RequirePermissions(Permission.TENANTS_USAGE_READ)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @AllowInactiveTenantForGlobalRoles()
  @ApiOperation({ summary: 'Get tenant quota and usage snapshot' })
  @ApiOkResponse({ description: 'Current tenant usage and quotas' })
  async getTenantUsage(
    @Param('tenantId') tenantId: string,
  ): Promise<TenantQuotaSnapshot> {
    return this.tenantsService.getTenantUsage(tenantId);
  }
}
