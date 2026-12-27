import {
  type MentorOverviewResponse,
  type PlatformAnalyticsOverviewSnapshot,
  Role,
  type TenantAnalyticsOverviewSnapshot,
} from '@fun-code/contracts';
import {
  analyticsExportQuerySchema,
  type AnalyticsExportQueryInput,
} from '@fun-code/validation';
import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  AllowGlobalRoles,
  RequirePermissions,
  RequireRoles,
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import { AnalyticsService, type Student360Response } from './analytics.service';

@ApiTags('students')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: true })
@Controller('students')
export class Student360Controller {
  constructor(
    @Inject(AnalyticsService)
    private readonly analyticsService: AnalyticsService,
  ) {}

  @Get(':studentId/360')
  @RequireTenant()
  @RequireRoles(Role.STUDENT, Role.MENTOR, Role.COLLEGE_ADMIN)
  @RequirePermissions(Permission.ACADEMICS_READ)
  @ApiOperation({
    summary:
      'Get materialized Student 360 snapshot (self, assigned mentor, or scoped College Admin only)',
  })
  async getStudent360(
    @Req() request: AppRequest,
    @Param('studentId') studentId: string,
  ): Promise<Student360Response> {
    const { actorId, actorRole, tenantId } = requireAnalyticsActor(request);
    return this.analyticsService.getStudent360(
      tenantId,
      studentId,
      actorId,
      actorRole,
    );
  }
}

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(
    @Inject(AnalyticsService)
    private readonly analyticsService: AnalyticsService,
  ) {}

  @Get('mentor/overview')
  @RequireTenant()
  @RequireRoles(Role.MENTOR, Role.COLLEGE_ADMIN, Role.COLLEGE_COORDINATOR)
  @RequirePermissions(Permission.MENTOR_GUIDE)
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @ApiOperation({
    summary:
      'Get assigned students with HEALTHY | ATTENTION | CRITICAL states and evidence reasons',
  })
  async getMentorOverview(
    @Req() request: AppRequest,
  ): Promise<MentorOverviewResponse> {
    const { actorId, tenantId } = requireAnalyticsActor(request);
    return this.analyticsService.getMentorOverview(tenantId, actorId);
  }

  @Get('tenants/:tenantId/overview')
  @RequireTenant()
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequireRoles(
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
  )
  @RequirePermissions(Permission.TENANTS_USAGE_READ, Permission.ACADEMICS_READ)
  @ApiOperation({
    summary:
      'Get materialized College Admin cohort analytics, CPI, and skill-gap heatmap',
  })
  async getTenantOverview(
    @Req() request: AppRequest,
  ): Promise<TenantAnalyticsOverviewSnapshot> {
    const { tenantId } = requireAnalyticsActor(request);
    return this.analyticsService.getTenantOverview(tenantId);
  }

  @Get('platform/overview')
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequirePermissions(Permission.TENANTS_LIST)
  @ApiOperation({
    summary:
      'Get materialized Super/Platform Admin global KPIs, top colleges, and system health',
  })
  async getPlatformOverview(): Promise<PlatformAnalyticsOverviewSnapshot> {
    return this.analyticsService.getPlatformOverview();
  }

  @Get('platform/export')
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequirePermissions(
    Permission.TENANTS_LIST,
    Permission.AUDIT_LOGS_READ_GLOBAL,
  )
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({
    summary:
      'Export materialized global platform analytics CSV (Super/Platform Admin only, audited)',
  })
  async exportPlatformAnalytics(
    @Req() request: AppRequest,
    @Query(new ZodValidationPipe(analyticsExportQuerySchema))
    _query: AnalyticsExportQueryInput,
    @Res({ passthrough: true }) response?: Response,
  ): Promise<string> {
    if (!request.auth || !request.auth.globalRole) {
      throw new UnauthorizedException({
        code: 'GLOBAL_ADMIN_REQUIRED',
        message: 'Verified global administrator role is required',
      });
    }
    response?.setHeader(
      'Content-Disposition',
      'attachment; filename="platform-analytics.csv"',
    );
    return this.analyticsService.exportPlatformAnalyticsCsv(
      request.auth.uid,
      request.auth.globalRole,
      {
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
      },
    );
  }

  @Get('tenants/:tenantId/export')
  @RequireTenant()
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequireRoles(Role.COLLEGE_ADMIN, Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequirePermissions(
    Permission.TENANTS_USAGE_READ,
    Permission.AUDIT_LOGS_READ_TENANT,
  )
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @ApiOperation({
    summary:
      'Export materialized tenant cohort analytics CSV (strictly rolechecked & audited)',
  })
  async exportTenantAnalytics(
    @Req() request: AppRequest,
    @Query(new ZodValidationPipe(analyticsExportQuerySchema))
    _query: AnalyticsExportQueryInput,
    @Res({ passthrough: true }) response?: Response,
  ): Promise<string> {
    const { actorId, actorRole, tenantId, meta } =
      requireAnalyticsActor(request);
    response?.setHeader(
      'Content-Disposition',
      `attachment; filename="tenant-${tenantId}-analytics.csv"`,
    );
    return this.analyticsService.exportTenantAnalyticsCsv(
      tenantId,
      actorId,
      actorRole,
      meta,
    );
  }
}

function requireAnalyticsActor(request: AppRequest): {
  actorId: string;
  actorRole: Role;
  tenantId: string;
  meta: { ipAddress?: string; userAgent?: string };
} {
  if (!request.auth) {
    throw new UnauthorizedException({
      code: 'AUTH_REQUIRED',
      message: 'Authenticated user context is required',
    });
  }
  const actorRole = request.tenantContext?.role;
  const tenantId = request.tenantContext?.tenantId.trim() ?? '';
  if (!actorRole || !tenantId) {
    throw new UnauthorizedException({
      code: 'TENANT_CONTEXT_REQUIRED',
      message: 'Verified tenant role and tenant context are required',
    });
  }
  return {
    actorId: request.auth.uid,
    actorRole,
    tenantId,
    meta: {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
    },
  };
}
