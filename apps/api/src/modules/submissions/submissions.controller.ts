import {
  type CursorPaginationResult,
  Role,
  type Submission,
} from '@fun-code/contracts';
import {
  createSubmissionSchema,
  type CreateSubmissionInput,
  cursorPaginationQuerySchema,
  type CursorPaginationQueryInput,
} from '@fun-code/validation';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { RateLimit } from '../../common/guards/rate-limit.guard';
import { Idempotent } from '../../common/interceptors/idempotency.interceptor';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  RequirePermissions,
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import {
  type CreateSubmissionResult,
  SubmissionsService,
} from './submissions.service';

@ApiTags('submissions')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: true })
@RequireTenant()
@Controller('submissions')
export class SubmissionsController {
  constructor(private readonly submissionsService: SubmissionsService) {}

  @Post()
  @RateLimit('submit')
  @Idempotent({ required: true })
  @RequirePermissions(Permission.SUBMISSIONS_CREATE)
  @ApiOperation({ summary: 'Submit code for isolated asynchronous judging' })
  @ApiOkResponse({ description: 'Submission queued in BullMQ' })
  async createSubmission(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createSubmissionSchema))
    body: CreateSubmissionInput,
  ): Promise<CreateSubmissionResult> {
    const { auth, tenantId } = this.requireContext(request);
    return this.submissionsService.createSubmission(tenantId, auth, body, {
      requestId: request.requestId,
    });
  }

  @Get()
  @RequirePermissions(Permission.SUBMISSIONS_READ)
  @ApiOperation({ summary: 'List tenant-scoped submissions' })
  @ApiOkResponse({ description: 'Cursor-paginated submissions' })
  async listSubmissions(
    @Req() request: AppRequest,
    @Query(new ZodValidationPipe(cursorPaginationQuerySchema))
    query: CursorPaginationQueryInput,
  ): Promise<CursorPaginationResult<Submission>> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.submissionsService.listSubmissions(tenantId, auth, role, query);
  }

  @Get(':submissionId')
  @RequirePermissions(Permission.SUBMISSIONS_READ)
  @ApiOperation({ summary: 'Get submission details by ID' })
  @ApiOkResponse({ description: 'Submission record' })
  async getSubmission(
    @Req() request: AppRequest,
    @Param('submissionId') submissionId: string,
  ): Promise<Submission> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.submissionsService.getSubmission(
      tenantId,
      auth,
      role,
      submissionId,
    );
  }

  @Post(':submissionId/retry')
  @HttpCode(HttpStatus.OK)
  @RateLimit('submit')
  @Idempotent()
  @RequirePermissions(Permission.SUBMISSIONS_CREATE)
  @ApiOperation({ summary: 'Retry a failed or system-error submission job' })
  @ApiOkResponse({ description: 'Submission re-queued in BullMQ' })
  async retrySubmission(
    @Req() request: AppRequest,
    @Param('submissionId') submissionId: string,
  ): Promise<CreateSubmissionResult> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.submissionsService.retrySubmission(
      tenantId,
      auth,
      role,
      submissionId,
      {
        requestId: request.requestId,
        ipAddress: request.ip,
        userAgent: request.header('user-agent'),
      },
    );
  }

  private requireContext(request: AppRequest): {
    auth: NonNullable<AppRequest['auth']>;
    tenantId: string;
    role: Role;
  } {
    if (!request.auth || !request.tenantContext) {
      throw new UnauthorizedException({
        code: 'AUTH_TENANT_CONTEXT_REQUIRED',
        message: 'Verified auth and tenant context are required',
      });
    }
    return {
      auth: request.auth,
      tenantId: request.tenantContext.tenantId,
      role: request.tenantContext.role,
    };
  }
}
