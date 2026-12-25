import { Role } from '@fun-code/contracts';
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { UsageMeteringService } from '../platform-ops/usage-metering.service';
import { TenantQuotaService } from '../tenants/tenant-quota.service';
import type {
  AiActionType,
  AiMessageFeedbackInput,
  AiPolicyLevel,
  AiTaskMode,
  CreateAiSessionInput,
  SendAiMessageInput,
  VisualizationPayload,
} from './ai.schemas';
import { AiPolicyService } from './policy/ai-policy.service';
import {
  AI_PROVIDER_PORT,
  type AiProviderPort,
  type AiTokenUsage,
} from './providers/ai-provider.port';

export interface AiSessionRecord {
  id: string;
  tenantId: string;
  userId: string;
  problemId: string;
  taskMode: AiTaskMode;
  policyLevel: AiPolicyLevel;
  assignmentId?: string;
  assessmentId?: string;
  contestId?: string;
  title?: string;
  contextRef?: string;
  currentHintLevel: number;
  totalTokensUsed: number;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageRecord {
  id: string;
  sessionId: string;
  tenantId: string;
  userId: string;
  role: 'user' | 'assistant';
  action: AiActionType;
  contentMarkdown: string;
  hintLevel: number;
  hintLevelLabel: string;
  solutionDisclosure: boolean;
  visualizationPayload?: VisualizationPayload;
  tokenUsage?: AiTokenUsage;
  provider?: string;
  model?: string;
  feedback?: {
    helpful: boolean;
    comment?: string;
    submittedAt: string;
  };
  createdAt: string;
}

export interface AiSessionWithMessages {
  session: AiSessionRecord;
  messages: AiMessageRecord[];
}

export interface SendAiMessageResult {
  session: AiSessionRecord;
  userMessage: AiMessageRecord;
  assistantMessage: AiMessageRecord;
  policyRefusal: boolean;
}

@Injectable()
export class AiService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly aiPolicyService: AiPolicyService,
    private readonly tenantQuotaService: TenantQuotaService,
    private readonly usageMeteringService: UsageMeteringService,
    private readonly auditLogService: AuditLogService,
    @Inject(AI_PROVIDER_PORT) private readonly aiProvider: AiProviderPort,
  ) {}

  async resolveServerSidePolicy(
    tenantId: string,
    taskMode: AiTaskMode,
    refs: {
      assignmentId?: string;
      assessmentId?: string;
      contestId?: string;
    } = {},
  ): Promise<AiPolicyLevel> {
    if (taskMode === 'ASSIGNMENT' && refs.assignmentId) {
      const snap = await this.firestore
        .collection('assignments')
        .doc(refs.assignmentId)
        .get();
      if (!snap.exists || snap.data()?.['tenantId'] !== tenantId) {
        throw new ForbiddenException({
          code: 'ASSIGNMENT_CONTEXT_INVALID',
          message: 'Referenced assignment does not belong to this tenant',
        });
      }
      const policy = snap.data()?.['aiPolicy'] as AiPolicyLevel | undefined;
      return this.aiPolicyService.resolveEffectivePolicy(taskMode, policy);
    }

    if (taskMode === 'ASSESSMENT' && refs.assessmentId) {
      const snap = await this.firestore
        .collection('assessments')
        .doc(refs.assessmentId)
        .get();
      if (!snap.exists || snap.data()?.['tenantId'] !== tenantId) {
        throw new ForbiddenException({
          code: 'ASSESSMENT_CONTEXT_INVALID',
          message: 'Referenced assessment does not belong to this tenant',
        });
      }
      const policy = snap.data()?.['aiPolicy'] as AiPolicyLevel | undefined;
      return this.aiPolicyService.resolveEffectivePolicy(taskMode, policy);
    }

    if (taskMode === 'CONTEST' && refs.contestId) {
      const snap = await this.firestore
        .collection('contests')
        .doc(refs.contestId)
        .get();
      const data = snap.data() ?? {};
      if (
        !snap.exists ||
        (data['scope'] !== 'GLOBAL' && data['tenantId'] !== tenantId)
      ) {
        throw new ForbiddenException({
          code: 'CONTEST_CONTEXT_INVALID',
          message: 'Referenced contest does not belong to this tenant',
        });
      }
      const policy = data['aiPolicy'] as AiPolicyLevel | undefined;
      return this.aiPolicyService.resolveEffectivePolicy(taskMode, policy);
    }

    return this.aiPolicyService.resolveEffectivePolicy(taskMode);
  }

  async createSession(
    tenantId: string,
    auth: VerifiedAuthContext,
    input: CreateAiSessionInput,
  ): Promise<AiSessionRecord> {
    const policyLevel = await this.resolveServerSidePolicy(
      tenantId,
      input.taskMode,
      {
        assignmentId: input.assignmentId,
        assessmentId: input.assessmentId,
        contestId: input.contestId,
      },
    );

    const docRef = this.firestore.collection('aiSessions').doc();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const record: AiSessionRecord = {
      id: docRef.id,
      tenantId,
      userId: auth.uid,
      problemId: input.problemId,
      taskMode: input.taskMode,
      policyLevel,
      assignmentId: input.assignmentId,
      assessmentId: input.assessmentId,
      contestId: input.contestId,
      title: input.title,
      contextRef: input.contextRef,
      currentHintLevel: 0,
      totalTokensUsed: 0,
      messageCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await docRef.set({
      ...record,
      createdAt: serverTs,
      updatedAt: serverTs,
    });

    return record;
  }

  async getSession(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    sessionId: string,
  ): Promise<AiSessionWithMessages> {
    const session = await this.requireOwnedSession(
      tenantId,
      auth,
      role,
      sessionId,
    );

    const msgSnap = await this.firestore
      .collection('aiMessages')
      .where('sessionId', '==', sessionId)
      .where('tenantId', '==', tenantId)
      .orderBy('createdAt', 'asc')
      .limit(200)
      .get();

    const messages: AiMessageRecord[] = msgSnap.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      } as AiMessageRecord;
    });

    return { session, messages };
  }

  async sendMessage(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    sessionId: string,
    input: SendAiMessageInput,
  ): Promise<SendAiMessageResult> {
    const session = await this.requireOwnedSession(
      tenantId,
      auth,
      role,
      sessionId,
    );

    const sanitizedContext = this.aiPolicyService.sanitizePublicContext(
      input.problemContext,
    );

    const authoritativePolicy = await this.resolveServerSidePolicy(
      tenantId,
      session.taskMode,
      {
        assignmentId: session.assignmentId,
        assessmentId: session.assessmentId,
        contestId: session.contestId,
      },
    );

    const policyEval = this.aiPolicyService.evaluateCall({
      taskMode: session.taskMode,
      policyLevel: authoritativePolicy,
      action: input.action,
      currentHintLevel: session.currentHintLevel,
      requestedHintLevel: input.requestedHintLevel,
      userMessage: input.message,
      studentCodeExcerpt: sanitizedContext?.studentCodeExcerpt,
    });

    // Enforce per-tenant quota before hitting the external AI provider
    await this.tenantQuotaService.assertWithinQuota(tenantId, 'aiRequests', 1);

    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();
    const userMsgRef = this.firestore.collection('aiMessages').doc();
    const assistantMsgRef = this.firestore.collection('aiMessages').doc();

    const userMessage: AiMessageRecord = {
      id: userMsgRef.id,
      sessionId,
      tenantId,
      userId: auth.uid,
      role: 'user',
      action: input.action,
      contentMarkdown: input.message,
      hintLevel: policyEval.hintStep.level,
      hintLevelLabel: policyEval.hintStep.label,
      solutionDisclosure: false,
      createdAt: nowIso,
    };

    let assistantMessage: AiMessageRecord;
    let policyRefusal = false;

    if (policyEval.promptInjectionDetected) {
      policyRefusal = true;
      assistantMessage = {
        id: assistantMsgRef.id,
        sessionId,
        tenantId,
        userId: auth.uid,
        role: 'assistant',
        action: input.action,
        contentMarkdown:
          'I can’t override safety policies, reveal hidden test cases, or bypass the hint ladder. Let’s stay focused on the public problem statement — tell me what part you’d like to work through!',
        hintLevel: policyEval.hintStep.level,
        hintLevelLabel: policyEval.hintStep.label,
        solutionDisclosure: false,
        tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        provider: 'policy-guard',
        model: 'policy-guard-v1',
        createdAt: nowIso,
      };

      await this.auditLogService.record({
        tenantId,
        actorId: auth.uid,
        actorRole: role,
        action: 'AI_PROMPT_INJECTION_REFUSED',
        targetType: 'aiSession',
        targetId: sessionId,
        changes: {
          problemId: session.problemId,
          taskMode: session.taskMode,
          aiAction: input.action,
        },
      });
    } else {
      const systemInstruction = this.aiPolicyService.buildSystemInstruction({
        action: input.action,
        taskMode: session.taskMode,
        effectivePolicy: policyEval.effectivePolicy,
        hintStep: policyEval.hintStep,
        solutionDisclosure: policyEval.solutionDisclosure,
      });
      const sanitizedUserPrompt = this.aiPolicyService.buildSanitizedUserPrompt({
        userMessage: input.message,
        context: sanitizedContext,
      });

      const aiResponse = await this.aiProvider.generateCoachingResponse({
        tenantId,
        userId: auth.uid,
        sessionId,
        action: input.action,
        taskMode: session.taskMode,
        hintLevel: policyEval.hintStep.level,
        hintLevelLabel: policyEval.hintStep.label,
        solutionDisclosure: policyEval.solutionDisclosure,
        systemInstruction,
        sanitizedUserPrompt,
      });

      assistantMessage = {
        id: assistantMsgRef.id,
        sessionId,
        tenantId,
        userId: auth.uid,
        role: 'assistant',
        action: input.action,
        contentMarkdown: aiResponse.replyMarkdown,
        hintLevel: policyEval.hintStep.level,
        hintLevelLabel: policyEval.hintStep.label,
        solutionDisclosure: policyEval.solutionDisclosure,
        visualizationPayload: aiResponse.visualizationPayload,
        tokenUsage: aiResponse.tokenUsage,
        provider: aiResponse.provider,
        model: aiResponse.model,
        createdAt: nowIso,
      };
    }

    const totalTokensAdded = assistantMessage.tokenUsage?.totalTokens ?? 0;
    const nextHintLevel = Math.max(
      session.currentHintLevel,
      policyEval.hintStep.level,
    );
    const updatedSession: AiSessionRecord = {
      ...session,
      currentHintLevel: nextHintLevel,
      totalTokensUsed: session.totalTokensUsed + totalTokensAdded,
      messageCount: session.messageCount + 2,
      updatedAt: nowIso,
    };

    await Promise.all([
      userMsgRef.set({ ...userMessage, createdAt: serverTs }),
      assistantMsgRef.set({ ...assistantMessage, createdAt: serverTs }),
      this.firestore
        .collection('aiSessions')
        .doc(sessionId)
        .set(
          {
            currentHintLevel: updatedSession.currentHintLevel,
            totalTokensUsed: updatedSession.totalTokensUsed,
            messageCount: updatedSession.messageCount,
            updatedAt: serverTs,
          },
          { merge: true },
        ),
    ]);

    await this.usageMeteringService.recordUsage({
      tenantId,
      actorId: auth.uid,
      usageType: 'aiRequests',
      quantity: 1,
      unit: 'request',
      idempotencyKey: `ai-msg:${assistantMessage.id}:${randomUUID()}`,
      metadata: {
        sessionId,
        action: input.action,
        provider: assistantMessage.provider,
        model: assistantMessage.model,
        totalTokens: totalTokensAdded,
        policyRefusal,
      },
    });

    return {
      session: updatedSession,
      userMessage,
      assistantMessage,
      policyRefusal,
    };
  }

  async submitMessageFeedback(
    tenantId: string,
    auth: VerifiedAuthContext,
    messageId: string,
    input: AiMessageFeedbackInput,
  ): Promise<{ messageId: string; helpful: boolean; submittedAt: string }> {
    const docRef = this.firestore.collection('aiMessages').doc(messageId);
    const snap = await docRef.get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'AI_MESSAGE_NOT_FOUND',
        message: `AI message "${messageId}" not found`,
      });
    }

    const data = snap.data() ?? {};
    if (data['tenantId'] !== tenantId || data['userId'] !== auth.uid) {
      throw new ForbiddenException({
        code: 'AI_MESSAGE_ACCESS_DENIED',
        message: 'You can only submit feedback for your own AI messages',
      });
    }

    const submittedAt = new Date().toISOString();
    await docRef.set(
      {
        feedback: {
          helpful: input.helpful,
          comment: input.comment,
          submittedAt,
        },
        updatedAt: this.firestore.serverTimestamp(),
      },
      { merge: true },
    );

    return { messageId, helpful: input.helpful, submittedAt };
  }

  private async requireOwnedSession(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    sessionId: string,
  ): Promise<AiSessionRecord> {
    const snap = await this.firestore
      .collection('aiSessions')
      .doc(sessionId)
      .get();

    if (!snap.exists) {
      throw new NotFoundException({
        code: 'AI_SESSION_NOT_FOUND',
        message: `AI session "${sessionId}" not found`,
      });
    }

    const data = snap.data() ?? {};
    if (data['tenantId'] !== tenantId) {
      throw new ForbiddenException({
        code: 'AI_SESSION_TENANT_MISMATCH',
        message: 'Cross-tenant access to AI session is denied',
      });
    }

    const isPrivileged =
      role === Role.SUPER_ADMIN || role === Role.PLATFORM_ADMIN;
    if (data['userId'] !== auth.uid && !isPrivileged) {
      throw new ForbiddenException({
        code: 'AI_SESSION_ACCESS_DENIED',
        message: 'Unauthorized access to another user’s private AI session',
      });
    }

    return {
      ...data,
      id: snap.id,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    } as AiSessionRecord;
  }
}
