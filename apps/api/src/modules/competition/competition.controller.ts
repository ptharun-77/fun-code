import { Role } from '@fun-code/contracts';
import {
  Body,
  Controller,
  Get,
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
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  RequireRoles,
  RequireTenant,
} from '../identity-auth/decorators/auth.decorators';
import {
  type CreateContestInput,
  createContestSchema,
  type UpdateLeaderboardScoreInput,
  updateLeaderboardScoreSchema,
} from './competition.schemas';
import {
  CompetitionService,
  type ContestParticipantRecord,
  type ContestRecord,
  type LeaderboardDeltaEvent,
  type LeaderboardSnapshotResponse,
} from './competition.service';

@ApiTags('competition')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: true })
@RequireTenant()
@Controller()
export class CompetitionController {
  constructor(private readonly competitionService: CompetitionService) {}

  @Post('contests')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.CONTEST_MANAGER,
  )
  @ApiOperation({ summary: 'Create a contest' })
  async createContest(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createContestSchema))
    body: CreateContestInput,
  ): Promise<ContestRecord> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.competitionService.createContest(
      tenantId,
      auth.uid,
      body,
      role,
    );
  }

  @Get('contests')
  @ApiOperation({ summary: 'List visible contests for the tenant' })
  async listContests(@Req() request: AppRequest): Promise<ContestRecord[]> {
    const { tenantId } = this.requireContext(request);
    return this.competitionService.listContests(tenantId);
  }

  @Post('contests/:id/register')
  @ApiOperation({ summary: 'Register current user for a contest' })
  async register(
    @Req() request: AppRequest,
    @Param('id') contestId: string,
  ): Promise<ContestParticipantRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.competitionService.registerParticipant(
      tenantId,
      auth.uid,
      auth.displayName,
      contestId,
    );
  }

  @Post('contests/:id/finalize')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.COLLEGE_ADMIN,
    Role.CONTEST_MANAGER,
  )
  @ApiOperation({ summary: 'Finalize a contest and broadcast contest.ended' })
  async finalize(
    @Req() request: AppRequest,
    @Param('id') contestId: string,
  ): Promise<ContestRecord> {
    const { tenantId } = this.requireContext(request);
    return this.competitionService.finalizeContest(tenantId, contestId);
  }

  @Get('leaderboards/:scope')
  @ApiOperation({ summary: 'Fetch ranked leaderboard snapshot' })
  async getLeaderboard(
    @Req() request: AppRequest,
    @Param('scope') scope: string,
    @Query('timeframe') timeframe?: string,
    @Query('collegeId') collegeId?: string,
    @Query('search') search?: string,
    @Query('cursor') cursor?: string,
  ): Promise<LeaderboardSnapshotResponse> {
    const { tenantId } = this.requireContext(request);
    return this.competitionService.getLeaderboard(tenantId, scope, {
      timeframe,
      collegeId,
      search,
      cursor,
    });
  }

  @Post('leaderboards/scores')
  @RequireRoles(
    Role.SUPER_ADMIN,
    Role.PLATFORM_ADMIN,
    Role.CONTEST_MANAGER,
  )
  @ApiOperation({
    summary:
      'Update a user score in Redis Sorted Set + Firestore snapshot (platform admin or verified contest evaluation)',
  })
  async updateScore(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(updateLeaderboardScoreSchema))
    body: UpdateLeaderboardScoreInput,
  ): Promise<LeaderboardDeltaEvent> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.competitionService.updateLeaderboardScore(tenantId, body, {
      uid: auth.uid,
      role,
    });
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
