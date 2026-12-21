import { Role } from '@fun-code/contracts';
import {
  Body,
  Controller,
  Get,
  Param,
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
import { RateLimit } from '../../common/guards/rate-limit.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AppRequest } from '../../common/types/request-context';
import { RequireTenant } from '../identity-auth/decorators/auth.decorators';
import {
  AiSignalsService,
  type LearningSignalResponse,
} from './ai-signals.service';
import {
  type AiMessageFeedbackInput,
  aiMessageFeedbackSchema,
  type CreateAiSessionInput,
  createAiSessionSchema,
  type LearningSignalInput,
  learningSignalSchema,
  type SendAiMessageInput,
  sendAiMessageSchema,
} from './ai.schemas';
import {
  AiService,
  type AiSessionRecord,
  type AiSessionWithMessages,
  type SendAiMessageResult,
} from './ai.service';

@ApiTags('ai')
@ApiBearerAuth()
@ApiHeader({ name: 'x-tenant-id', required: true })
@RequireTenant()
@RateLimit('ai')
@Controller('ai')
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly aiSignalsService: AiSignalsService,
  ) {}

  @Post('sessions')
  @ApiOperation({ summary: 'Create a new policy-aware AI coaching session' })
  @ApiOkResponse({ description: 'Created AI coaching session' })
  async createSession(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(createAiSessionSchema))
    body: CreateAiSessionInput,
  ): Promise<AiSessionRecord> {
    const { auth, tenantId } = this.requireContext(request);
    return this.aiService.createSession(tenantId, auth, body);
  }

  @Get('sessions/:sessionId')
  @ApiOperation({ summary: 'Get AI coaching session and messages' })
  @ApiOkResponse({ description: 'AI session with ordered messages' })
  async getSession(
    @Req() request: AppRequest,
    @Param('sessionId') sessionId: string,
  ): Promise<AiSessionWithMessages> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.aiService.getSession(tenantId, auth, role, sessionId);
  }

  @Post('sessions/:sessionId/messages')
  @ApiOperation({
    summary:
      'Send a message to the AI Coach with progressive hint ladder and policy checks',
  })
  @ApiOkResponse({ description: 'User and AI assistant messages persisted' })
  async sendMessage(
    @Req() request: AppRequest,
    @Param('sessionId') sessionId: string,
    @Body(new ZodValidationPipe(sendAiMessageSchema))
    body: SendAiMessageInput,
  ): Promise<SendAiMessageResult> {
    const { auth, tenantId, role } = this.requireContext(request);
    return this.aiService.sendMessage(tenantId, auth, role, sessionId, body);
  }

  @Post('messages/:messageId/feedback')
  @ApiOperation({ summary: 'Submit helpfulness feedback for an AI message' })
  @ApiOkResponse({ description: 'Feedback recorded' })
  async submitFeedback(
    @Req() request: AppRequest,
    @Param('messageId') messageId: string,
    @Body(new ZodValidationPipe(aiMessageFeedbackSchema))
    body: AiMessageFeedbackInput,
  ): Promise<{ messageId: string; helpful: boolean; submittedAt: string }> {
    const { auth, tenantId } = this.requireContext(request);
    return this.aiService.submitMessageFeedback(
      tenantId,
      auth,
      messageId,
      body,
    );
  }

  @Post('signals')
  @ApiOperation({
    summary:
      'Record minimal learning/integrity signal (never accepts raw clipboard text)',
  })
  @ApiOkResponse({
    description:
      'Gentle coaching trigger (practice) or neutral human-review signal (assessment)',
  })
  async recordSignal(
    @Req() request: AppRequest,
    @Body(new ZodValidationPipe(learningSignalSchema))
    body: LearningSignalInput,
  ): Promise<LearningSignalResponse> {
    const { auth, tenantId } = this.requireContext(request);
    return this.aiSignalsService.processSignal(tenantId, auth.uid, body);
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
