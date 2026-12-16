import {
  acceptInvitationSchema,
  type AcceptInvitationInput,
} from '@fun-code/validation';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { RateLimit } from '../../common/guards/rate-limit.guard';
import { Idempotent } from '../../common/interceptors/idempotency.interceptor';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import {
  IdentityAuthService,
  type AcceptInvitationResult,
  type MeResponse,
  type RevokeSessionsResult,
} from './identity-auth.service';

@ApiTags('auth')
@ApiBearerAuth()
@Controller()
export class IdentityAuthController {
  constructor(private readonly identityAuthService: IdentityAuthService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get authenticated user profile and memberships' })
  @ApiOkResponse({ description: 'Verified user context and memberships' })
  async getMe(@Req() request: AppRequest): Promise<MeResponse> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    return this.identityAuthService.getMe(request.auth);
  }

  @Post('auth/invitations/accept')
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @Idempotent()
  @ApiOperation({ summary: 'Accept a tenant invitation' })
  @ApiOkResponse({ description: 'Membership activated' })
  async acceptInvitation(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(acceptInvitationSchema))
    body: AcceptInvitationInput,
  ): Promise<AcceptInvitationResult> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    return this.identityAuthService.acceptInvitation(request.auth, body, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
    });
  }

  @Post('auth/revoke-sessions')
  @HttpCode(HttpStatus.OK)
  @RateLimit('auth')
  @ApiOperation({ summary: 'Revoke all refresh tokens for current user' })
  @ApiOkResponse({ description: 'Refresh tokens revoked' })
  async revokeSessions(
    @Req() request: AppRequest,
  ): Promise<RevokeSessionsResult> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    return this.identityAuthService.revokeSessions(request.auth, {
      ipAddress: request.ip,
      userAgent: request.header('user-agent'),
    });
  }
}
