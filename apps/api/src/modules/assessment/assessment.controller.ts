import { Role } from '@fun-code/contracts';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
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
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  RequireRoles,
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import {
  type AutosaveAttemptInput,
  autosaveAttemptSchema,
  type CreateAssessmentInput,
  createAssessmentSchema,
  type CreateAssignmentInput,
  createAssignmentSchema,
  type ExtendAssignmentInput,
  extendAssignmentSchema,
  type IntegrityDecisionInput,
  integrityDecisionSchema,
} from './assessment.schemas';
import {
  type AssessmentAttemptRecord,
  type AssessmentRecord,
  AssessmentService,
  type AssignmentRecord,
  type IntegrityReviewRecord,
} from './assessment.service';

@ApiTags('assessment')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: true })
@RequireTenant()
@Controller()
export class AssessmentController {
  constructor(private readonly assessmentService: AssessmentService) {}

  // --- Assignments ---

  @Post('assignments')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
    Role.MENTOR,
  )
  @ApiOperation({ summary: 'Create a new assignment with AI policy' })
  @ApiOkResponse({ description: 'Created assignment' })
  async createAssignment(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createAssignmentSchema))
    body: CreateAssignmentInput,
  ): Promise<AssignmentRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.assessmentService.createAssignment(tenantId, auth.uid, body);
  }

  @Get('assignments')
  @ApiOperation({ summary: 'List tenant-scoped assignments' })
  @ApiOkResponse({ description: 'List of assignments' })
  async listAssignments(@Req() request: AppRequest): Promise<AssignmentRecord[]> {
    const { tenantId } = this.requireContext(request);
    return this.assessmentService.listAssignments(tenantId);
  }

  @Patch('assignments/:id/extend')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
    Role.MENTOR,
  )
  @ApiOperation({ summary: 'Extend an assignment deadline (auditable)' })
  @ApiOkResponse({ description: 'Extended assignment' })
  async extendAssignment(
    @Req() request: AppRequest,
    @Param('id') assignmentId: string,
    @Body(new ZodValidationPipe(extendAssignmentSchema))
    body: ExtendAssignmentInput,
  ): Promise<AssignmentRecord> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.assessmentService.extendAssignment(
      tenantId,
      auth,
      role,
      assignmentId,
      body,
    );
  }

  // --- Timed Assessments ---

  @Post('assessments')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @ApiOperation({ summary: 'Create a timed assessment' })
  async createAssessment(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createAssessmentSchema))
    body: CreateAssessmentInput,
  ): Promise<AssessmentRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.assessmentService.createAssessment(tenantId, auth.uid, body);
  }

  @Post('assessments/:id/attempts')
  @ApiOperation({ summary: 'Start a timed assessment attempt (server-authoritative)' })
  async startAttempt(
    @Req() request: AppRequest,
    @Param('id') assessmentId: string,
  ): Promise<{
    attempt: AssessmentAttemptRecord;
    policyNotice: {
      durationMinutes: number;
      aiPolicy: string;
      integritySignalsEnabled: string[];
    };
  }> {
    const { auth, tenantId } = this.requireContext(request);
    return this.assessmentService.startAttempt(tenantId, auth.uid, assessmentId);
  }

  @Get('assessment-attempts/:attemptId')
  @ApiOperation({ summary: 'Retrieve an owned assessment attempt for resume' })
  async getAttempt(
    @Req() request: AppRequest,
    @Param('attemptId') attemptId: string,
  ): Promise<AssessmentAttemptRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.assessmentService.getAttempt(tenantId, auth.uid, attemptId);
  }

  @Patch('assessment-attempts/:attemptId/autosave')
  @ApiOperation({ summary: 'Autosave assessment attempt answers' })
  async autosaveAttempt(
    @Req() request: AppRequest,
    @Param('attemptId') attemptId: string,
    @Body(new ZodValidationPipe(autosaveAttemptSchema))
    body: AutosaveAttemptInput,
  ): Promise<AssessmentAttemptRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.assessmentService.autosaveAttempt(
      tenantId,
      auth.uid,
      attemptId,
      body,
    );
  }

  @Post('assessment-attempts/:attemptId/submit')
  @ApiOperation({ summary: 'Submit timed assessment attempt and auto-score objective items' })
  async submitAttempt(
    @Req() request: AppRequest,
    @Param('attemptId') attemptId: string,
  ): Promise<AssessmentAttemptRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.assessmentService.submitAttempt(tenantId, auth.uid, attemptId);
  }

  // --- Integrity Review Queue ---

  @Get('assessments/:id/integrity-reviews')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
    Role.MENTOR,
  )
  @ApiOperation({ summary: 'List neutral integrity review bundles for an assessment' })
  async listIntegrityReviews(
    @Req() request: AppRequest,
    @Param('id') assessmentId: string,
  ): Promise<IntegrityReviewRecord[]> {
    const { tenantId } = this.requireContext(request);
    return this.assessmentService.listIntegrityReviews(tenantId, assessmentId);
  }

  @Post('assessments/:id/integrity-reviews/:reviewId/decision')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @ApiOperation({ summary: 'Log a human decision on an integrity review signal' })
  async logIntegrityDecision(
    @Req() request: AppRequest,
    @Param('id') assessmentId: string,
    @Param('reviewId') reviewId: string,
    @Body(new ZodValidationPipe(integrityDecisionSchema))
    body: IntegrityDecisionInput,
  ): Promise<{ reviewId: string; decision: string; reviewedAt: string }> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.assessmentService.logIntegrityDecision(
      tenantId,
      auth,
      role,
      assessmentId,
      reviewId,
      body,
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
