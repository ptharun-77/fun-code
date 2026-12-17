import { type LanguageRuntimeConfig, Role } from '@fun-code/contracts';
import {
  languageRuntimeConfigSchema,
  type LanguageRuntimeConfigInput,
  updateRuntimeStatusSchema,
  type UpdateRuntimeStatusInput,
} from '@fun-code/validation';
import {
  Body,
  Controller,
  Get,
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
  RequirePermissions,
  RequireRoles,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import {
  type PublicRuntimeMetadata,
  RuntimeRegistryService,
} from './runtime-registry.service';

@ApiTags('runtimes')
@ApiBearerAuth()
@Controller('runtimes')
export class RuntimeRegistryController {
  constructor(
    private readonly runtimeRegistryService: RuntimeRegistryService,
  ) {}

  @Get()
  @RequirePermissions(Permission.RUNTIMES_READ)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @ApiOperation({ summary: 'List supported programming language runtimes' })
  @ApiOkResponse({ description: 'List of configured runtimes' })
  async listRuntimes(
    @Req() request: AppRequest,
    @Query('includeDisabled') includeDisabled?: string,
  ): Promise<Array<LanguageRuntimeConfig | PublicRuntimeMetadata>> {
    const isPrivileged = this.isPlatformOperator(request);
    const runtimes = await this.runtimeRegistryService.listRuntimes({
      includeDisabled: isPrivileged && includeDisabled === 'true',
    });

    return isPrivileged
      ? runtimes
      : runtimes.map((runtime) =>
          this.runtimeRegistryService.toPublicMetadata(runtime),
        );
  }

  @Get(':languageId')
  @RequirePermissions(Permission.RUNTIMES_READ)
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @ApiOperation({ summary: 'Get runtime configuration by languageId' })
  @ApiOkResponse({ description: 'Language runtime metadata' })
  async getRuntime(
    @Req() request: AppRequest,
    @Param('languageId') languageId: string,
  ): Promise<LanguageRuntimeConfig | PublicRuntimeMetadata> {
    const runtime = await this.runtimeRegistryService.getRuntime(languageId);
    return this.isPlatformOperator(request)
      ? runtime
      : this.runtimeRegistryService.toPublicMetadata(runtime);
  }

  @Post()
  @Idempotent()
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequirePermissions(Permission.RUNTIMES_MANAGE)
  @ApiOperation({ summary: 'Register or update a language runtime configuration' })
  @ApiOkResponse({ description: 'Registered language runtime' })
  async registerRuntime(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(languageRuntimeConfigSchema))
    body: LanguageRuntimeConfigInput,
  ): Promise<LanguageRuntimeConfig> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    return this.runtimeRegistryService.registerRuntime(request.auth, body, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
    });
  }

  @Patch(':languageId/status')
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequirePermissions(Permission.RUNTIMES_MANAGE)
  @ApiOperation({ summary: 'Enable or disable a language runtime' })
  @ApiOkResponse({ description: 'Updated language runtime status' })
  async updateRuntimeStatus(
    @Req() request: AppRequest,
    @Param('languageId') languageId: string,
    @Body(new ZodValidationPipe(updateRuntimeStatusSchema))
    body: UpdateRuntimeStatusInput,
  ): Promise<LanguageRuntimeConfig> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    return this.runtimeRegistryService.updateRuntimeStatus(
      languageId,
      request.auth,
      body,
      {
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
      },
    );
  }

  private isPlatformOperator(request: AppRequest): boolean {
    const role = request.tenantContext?.role ?? request.auth?.globalRole;
    return role === Role.SUPER_ADMIN || role === Role.PLATFORM_ADMIN;
  }
}
