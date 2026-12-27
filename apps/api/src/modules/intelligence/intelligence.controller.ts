import {
  type GrowthScoreBreakdown,
  type GrowthScoreConfig,
  type MentorInterventionRecord,
  Role,
  type SkillNode,
  type SkillRecommendation,
} from '@fun-code/contracts';
import {
  evaluateGrowthScoreSchema,
  type EvaluateGrowthScoreInput,
  recommendationOverrideSchema,
  type RecommendationOverrideInput,
} from '@fun-code/validation';
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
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
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import { Permission } from '../identity-auth/rbac/permissions';
import { GrowthScoreService } from './growth-score.service';
import { IntelligenceService } from './intelligence.service';
import type { RecommendationOverrideRecord } from './recommendation.service';

@ApiTags('intelligence')
@ApiBearerAuth()
@Controller('intelligence')
export class IntelligenceController {
  constructor(
    @Inject(IntelligenceService)
    private readonly intelligenceService: IntelligenceService,
    @Inject(GrowthScoreService)
    private readonly growthScoreService: GrowthScoreService,
  ) {}

  @Get('skills')
  @ApiOperation({ summary: 'Get hierarchical Skill Graph with prerequisite links' })
  async getSkillGraph(): Promise<SkillNode[]> {
    return this.intelligenceService.getSkillGraph();
  }

  @Post('skills/seed')
  @RequireTenant()
  @AllowGlobalRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN)
  @RequireRoles(Role.SUPER_ADMIN, Role.PLATFORM_ADMIN, Role.COLLEGE_ADMIN)
  @RequirePermissions(Permission.ACADEMICS_MANAGE)
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @ApiOperation({ summary: 'Idempotently seed the hierarchical Skill Graph' })
  async seedSkillGraph(
    @Req() request: AppRequest,
  ): Promise<{ seededCount: number; skills: SkillNode[] }> {
    const { actorId, actorRole, tenantId, meta } = this.requireActor(request);
    return this.intelligenceService.seedSkillGraph(
      tenantId,
      actorId,
      actorRole,
      meta,
    );
  }

  @Get('growth-score/config')
  @ApiOperation({ summary: 'Get active versioned Growth Score weights & thresholds' })
  getGrowthScoreConfig(): GrowthScoreConfig {
    return this.growthScoreService.getConfig();
  }

  @Post('growth-score/evaluate')
  @ApiOperation({ summary: 'Compute versioned Growth Score breakdown (SRS §10.3)' })
  evaluateGrowthScore(
    @Body(new ZodValidationPipe(evaluateGrowthScoreSchema))
    body: EvaluateGrowthScoreInput,
  ): GrowthScoreBreakdown {
    return this.growthScoreService.calculateGrowthScore(
      body.components,
      body.evidenceCount,
    );
  }

  @Get('students/:studentId/recommendations')
  @RequireTenant()
  @RequireRoles(
    Role.STUDENT,
    Role.MENTOR,
    Role.COLLEGE_ADMIN,
    Role.COLLEGE_COORDINATOR,
  )
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @ApiOperation({
    summary: 'Get rule-based personalized recommendations with mentor overrides',
  })
  async getStudentRecommendations(
    @Req() request: AppRequest,
    @Param('studentId') studentId: string,
    @Query('includeDismissed') includeDismissed?: string,
  ): Promise<SkillRecommendation[]> {
    const { actorId, actorRole, tenantId } = this.requireActor(request);
    return this.intelligenceService.getStudentRecommendations(
      tenantId,
      studentId,
      actorId,
      actorRole,
      includeDismissed === 'true',
    );
  }

  @Get('students/:studentId/interventions')
  @RequireTenant()
  @RequireRoles(Role.MENTOR, Role.COLLEGE_ADMIN, Role.COLLEGE_COORDINATOR)
  @RequirePermissions(Permission.MENTOR_GUIDE)
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @ApiOperation({
    summary: 'List persisted mentor intervention history for a student with live mastery',
  })
  async listStudentInterventions(
    @Req() request: AppRequest,
    @Param('studentId') studentId: string,
  ): Promise<MentorInterventionRecord[]> {
    const { actorId, actorRole, tenantId } = this.requireActor(request);
    return this.intelligenceService.listStudentInterventions(
      tenantId,
      studentId,
      actorId,
      actorRole,
    );
  }

  @Post('students/:studentId/recommendations/:skillId/override')
  @Idempotent()
  @RequireTenant()
  @RequireRoles(Role.MENTOR, Role.COLLEGE_ADMIN, Role.COLLEGE_COORDINATOR)
  @RequirePermissions(Permission.MENTOR_GUIDE)
  @ApiHeader({ name: 'x-tenant-id', required: true })
  @ApiOperation({
    summary: 'Pin, override, or dismiss a student recommendation with reason and persisted intervention log',
  })
  async overrideStudentRecommendation(
    @Req() request: AppRequest,
    @Param('studentId') studentId: string,
    @Param('skillId') skillId: string,
    @Body(new ZodValidationPipe(recommendationOverrideSchema))
    body: RecommendationOverrideInput,
  ): Promise<RecommendationOverrideRecord> {
    const { actorId, actorRole, tenantId, meta } = this.requireActor(request);
    const idempotencyKey = request.header('idempotency-key')?.trim() || undefined;
    return this.intelligenceService.overrideStudentRecommendation(
      tenantId,
      studentId,
      skillId,
      actorId,
      actorRole,
      body,
      meta,
      idempotencyKey,
    );
  }

  private requireActor(request: AppRequest): {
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
}
