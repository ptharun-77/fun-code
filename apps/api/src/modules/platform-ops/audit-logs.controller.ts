import { Role } from '@fun-code/contracts';
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { auditLogQuerySchema, type AuditLogQueryInput } from '@fun-code/validation';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  AllowGlobalRoles,
  RequirePermissions,
  RequireRoles,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import { AuditLogService } from './audit-log.service';

@ApiTags('audit-logs')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditLogsController {
  constructor(
    @Inject(AuditLogService)
    private readonly auditLogService: AuditLogService,
  ) {}

  @Get()
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN, Role.COLLEGE_ADMIN)
  @RequirePermissions(Permission.AUDIT_LOGS_READ_TENANT)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @ApiOperation({
    summary:
      'List immutable audit logs (tenant-scoped for College Admin, global for Super/Platform Admin)',
  })
  @ApiOkResponse({ description: 'Cursor-paginated audit log entries' })
  async listAuditLogs(
    @Req() request: AppRequest,
    @Query(new ZodValidationPipe(auditLogQuerySchema)) query: AuditLogQueryInput,
  ) {
    const isGlobalAdmin =
      request.auth?.globalRole === Role.SUPER_ADMIN ||
      request.auth?.globalRole === Role.PLATFORM_ADMIN;

    const resolvedTenantId = request.tenantContext?.tenantId;

    if (!isGlobalAdmin) {
      if (!resolvedTenantId || request.tenantContext?.role !== Role.COLLEGE_ADMIN) {
        throw new BadRequestException({
          code: 'TENANT_CONTEXT_REQUIRED',
          message: 'Verified College Admin x-tenant-id context is required for audit queries',
        });
      }
      if (query.tenantId && query.tenantId !== resolvedTenantId) {
        throw new ForbiddenException({
          code: 'TENANT_SCOPE_MISMATCH',
          message: 'College Admin cannot query audit logs outside their active tenant',
        });
      }
      return this.auditLogService.list({
        tenantId: resolvedTenantId,
        cursor: query.cursor,
        limit: query.limit,
      });
    }

    return this.auditLogService.list({
      tenantId: query.tenantId ?? resolvedTenantId,
      cursor: query.cursor,
      limit: query.limit,
    });
  }
}
