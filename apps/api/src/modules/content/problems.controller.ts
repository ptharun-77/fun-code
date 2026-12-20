import {
  type CursorPaginationResult,
  type PublicProblemDetail,
  type PublicProblemSummary,
  Role,
  type TestSuite,
} from '@fun-code/contracts';
import {
  createCmsProblemSchema,
  type CreateCmsProblemInput,
  listProblemsQuerySchema,
  type ListProblemsQueryInput,
  reviewProblemSchema,
  type ReviewProblemInput,
  updateCmsProblemSchema,
  type UpdateCmsProblemInput,
  upsertTestSuiteSchema,
  type UpsertTestSuiteInput,
} from '@fun-code/validation';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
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
  OptionalAuth,
  RequirePermissions,
  RequireRoles,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import { type CmsProblemDetail, ProblemsService } from './problems.service';

@ApiTags('problems')
@Controller('problems')
export class ProblemsController {
  constructor(
    @Inject(ProblemsService) private readonly problemsService: ProblemsService,
  ) {}

  @Get()
  @OptionalAuth()
  @ApiOperation({
    summary:
      'Search and filter published problems (or CMS problems for authorized roles with includeAll=true); never leaks testSuites',
  })
  @ApiOkResponse({ description: 'Cursor-paginated problem summaries' })
  async listProblems(
    @Req() request: AppRequest,
    @Query(new ZodValidationPipe(listProblemsQuerySchema))
    query: ListProblemsQueryInput,
  ): Promise<CursorPaginationResult<PublicProblemSummary>> {
    const headerTenantId = request.header('x-tenant-id')?.trim();
    return this.problemsService.listProblems(query, {
      auth: request.auth,
      tenantId: request.tenantContext?.tenantId ?? (headerTenantId || undefined),
      role: request.tenantContext?.role,
    });
  }

  @Get('cms')
  @ApiBearerAuth()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_CREATE)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({
    summary: 'List all problems across workflow statuses for CMS admins/reviewers',
  })
  @ApiOkResponse({ description: 'Cursor-paginated CMS problem summaries' })
  async listCmsProblems(
    @Req() request: AppRequest,
    @Query(new ZodValidationPipe(listProblemsQuerySchema))
    query: ListProblemsQueryInput,
  ): Promise<CursorPaginationResult<PublicProblemSummary>> {
    const { auth, role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.listProblems(
      { ...query, includeAll: true },
      { auth, role, tenantId },
    );
  }

  @Get(':id/cms')
  @ApiBearerAuth()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_CREATE)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({
    summary:
      'Get full CMS problem metadata and version history (does not include hidden test suites)',
  })
  @ApiOkResponse({ description: 'CMS problem detail with versions' })
  async getCmsProblem(
    @Req() request: AppRequest,
    @Param('id') id: string,
  ): Promise<CmsProblemDetail> {
    const { role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.getCmsProblemDetail(id, role, tenantId);
  }

  @Get(':id/test-suites')
  @ApiBearerAuth()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_TEST_SUITES_MANAGE)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({
    summary:
      'Get strictly server-only hidden test suite and private editorial for CMS management',
  })
  @ApiOkResponse({ description: 'Hidden test suite for CMS editing' })
  async getTestSuite(
    @Req() request: AppRequest,
    @Param('id') id: string,
    @Query('versionId') versionId?: string,
  ): Promise<TestSuite | null> {
    const { role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.getTestSuiteForCms(
      id,
      role,
      tenantId,
      versionId,
    );
  }

  @Get(':slugOrId')
  @OptionalAuth()
  @ApiOperation({
    summary:
      'Get active published problem version, public sample examples, and starter code ONLY',
  })
  @ApiOkResponse({ description: 'Published problem detail without hidden tests' })
  async getProblem(
    @Req() request: AppRequest,
    @Param('slugOrId') slugOrId: string,
  ): Promise<PublicProblemDetail> {
    const headerTenantId = request.header('x-tenant-id')?.trim();
    return this.problemsService.getPublishedProblemBySlugOrId(slugOrId, {
      auth: request.auth,
      tenantId: request.tenantContext?.tenantId ?? (headerTenantId || undefined),
    });
  }

  @Post()
  @ApiBearerAuth()
  @Idempotent()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_CREATE)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({ summary: 'Create a new problem and optional initial draft version' })
  @ApiOkResponse({ description: 'Problem created' })
  async createProblem(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createCmsProblemSchema))
    body: CreateCmsProblemInput,
  ): Promise<CmsProblemDetail> {
    const { auth, role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.createProblem(auth, role, body, tenantId, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
      requestId: request.requestId,
    });
  }

  @Patch(':id')
  @ApiBearerAuth()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_CREATE)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({
    summary:
      'Update problem metadata/status or create a new draft version if published version is immutable',
  })
  @ApiOkResponse({ description: 'Problem updated' })
  async updateProblem(
    @Req() request: AppRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCmsProblemSchema))
    body: UpdateCmsProblemInput,
  ): Promise<CmsProblemDetail> {
    const { auth, role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.updateProblem(id, auth, role, body, tenantId, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
      requestId: request.requestId,
    });
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @Idempotent()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_REVIEW)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({
    summary:
      'Approve, reject, or request changes on a problem under review (audited)',
  })
  @ApiOkResponse({ description: 'Review action recorded' })
  async reviewProblem(
    @Req() request: AppRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewProblemSchema))
    body: ReviewProblemInput,
  ): Promise<CmsProblemDetail> {
    const { auth, role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.reviewProblem(id, auth, role, body, tenantId, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
      requestId: request.requestId,
    });
  }

  @Put(':id/test-suites')
  @ApiBearerAuth()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_TEST_SUITES_MANAGE)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({
    summary:
      'Upsert strictly server-only hidden test cases and private editorial (audited)',
  })
  @ApiOkResponse({ description: 'Server-only test suite saved' })
  async upsertTestSuite(
    @Req() request: AppRequest,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(upsertTestSuiteSchema))
    body: UpsertTestSuiteInput,
  ): Promise<TestSuite> {
    const { auth, role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.upsertTestSuite(
      id,
      auth,
      role,
      body,
      tenantId,
      {
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
        requestId: request.requestId,
      },
    );
  }

  @Delete(':id')
  @ApiBearerAuth()
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
    Role.COLLEGE_ADMIN,
  )
  @RequirePermissions(Permission.CONTENT_CREATE)
  @AllowGlobalRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTENT_REVIEWER,
  )
  @ApiOperation({ summary: 'Soft-delete / archive a problem (audited)' })
  @ApiOkResponse({ description: 'Problem soft-deleted' })
  async deleteProblem(
    @Req() request: AppRequest,
    @Param('id') id: string,
  ): Promise<{ id: string; deleted: true }> {
    const { auth, role, tenantId } = this.requireCmsContext(request);
    return this.problemsService.deleteProblem(id, auth, role, tenantId, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
      requestId: request.requestId,
    });
  }

  private requireCmsContext(request: AppRequest): {
    auth: NonNullable<AppRequest['auth']>;
    role: Role;
    tenantId?: string;
  } {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authenticated user context is required',
      });
    }
    const role = request.tenantContext?.role ?? request.auth.globalRole;
    if (!role) {
      throw new UnauthorizedException({
        code: 'ROLE_REQUIRED',
        message: 'Caller role is required',
      });
    }
    return {
      auth: request.auth,
      role,
      tenantId: request.tenantContext?.tenantId,
    };
  }
}
