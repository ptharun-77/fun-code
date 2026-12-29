import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
import { RequireTenant } from '../identity-auth/decorators/auth.decorators';
import {
  type NotificationPreferencesInput,
  notificationPreferencesSchema,
} from './communication.schemas';
import {
  CommunicationService,
  type NotificationRecord,
} from './communication.service';

@ApiTags('notifications')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: true })
@RequireTenant()
@Controller('notifications')
export class CommunicationController {
  constructor(private readonly communicationService: CommunicationService) {}

  @Get()
  @ApiOperation({ summary: 'List in-app notifications for current user' })
  async listNotifications(
    @Req() request: AppRequest,
  ): Promise<NotificationRecord[]> {
    const { auth, tenantId } = this.requireContext(request);
    return this.communicationService.listNotifications(tenantId, auth.uid);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Get notification preferences for current user' })
  async getPreferences(
    @Req() request: AppRequest,
  ): Promise<NotificationPreferencesInput> {
    const { auth, tenantId } = this.requireContext(request);
    return this.communicationService.getPreferences(tenantId, auth.uid);
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Update notification preferences' })
  async updatePreferences(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(notificationPreferencesSchema))
    body: NotificationPreferencesInput,
  ): Promise<NotificationPreferencesInput & { updatedAt: string }> {
    const { auth, tenantId } = this.requireContext(request);
    return this.communicationService.updatePreferences(
      tenantId,
      auth.uid,
      body,
    );
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a notification as read' })
  async markAsRead(
    @Req() request: AppRequest,
    @Param('id') notificationId: string,
  ): Promise<{ id: string; read: true }> {
    const { auth, tenantId } = this.requireContext(request);
    return this.communicationService.markAsRead(
      tenantId,
      auth.uid,
      notificationId,
    );
  }

  private requireContext(request: AppRequest): {
    auth: NonNullable<AppRequest['auth']>;
    tenantId: string;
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
    };
  }
}
