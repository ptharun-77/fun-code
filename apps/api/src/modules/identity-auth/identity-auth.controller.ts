import type { InvitationPreviewResponse } from '@fun-code/contracts';
import {
  acceptInvitationSchema,
  type AcceptInvitationInput,
  type UpdateMeInput,
  updateMeSchema,
} from '@fun-code/validation';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { AllowUnprovisionedAuth, Public } from './decorators/auth.decorators';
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

  @Patch('me')
  @ApiOperation({ summary: 'Update current user profile and privacy settings' })
  @ApiOkResponse({ description: 'Updated user profile and memberships' })
  async updateMe(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(updateMeSchema)) body: UpdateMeInput,
  ): Promise<MeResponse> {
    if (!request.auth) {
      throw new UnauthorizedException({
        code: 'AUTH_REQUIRED',
        message: 'Authentication required',
      });
    }
    const tenantId = request.header('x-tenant-id')?.trim() || undefined;
    return this.identityAuthService.updateMe(request.auth, tenantId, body);
  }

  @Public()
  @Get('auth/invitations/:token')
  @RateLimit('auth')
  @ApiOperation({ summary: 'Preview invitation metadata by token' })
  async previewInvitation(
    @Param('token') token: string,
  ): Promise<InvitationPreviewResponse> {
    return this.identityAuthService.previewInvitation(token);
  }

  @Post('auth/invitations/accept')
  @AllowUnprovisionedAuth()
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
