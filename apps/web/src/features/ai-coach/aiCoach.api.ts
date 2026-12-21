import { getWebEnv } from '../../lib/env';
import {
  type AiActionType,
  type AiChatMessage,
  type AiPolicyLevel,
  type AiTaskMode,
  HINT_LEVEL_LABELS,
  TWO_SUM_DEMO_VISUALIZATION,
} from './aiCoach.types';

export interface SendMessageParams {
  sessionId?: string;
  tenantId?: string;
  accessToken?: string;
  problemId: string;
  taskMode: AiTaskMode;
  policyLevel: AiPolicyLevel;
  action: AiActionType;
  message: string;
  currentHintLevel: number;
}

export interface SendMessageResult {
  sessionId: string;
  assistantMessage: AiChatMessage;
  nextHintLevel: number;
  usedFallbackDemo: boolean;
}

function buildLocalCoachFallback(params: SendMessageParams): SendMessageResult {
  const nextHintLevel =
    params.action === 'PROGRESSIVE_HINT'
      ? Math.min(8, params.currentHintLevel + 1)
      : params.currentHintLevel;
  const label = HINT_LEVEL_LABELS[nextHintLevel] ?? 'Concept Hint';

  if (params.action === 'VISUALIZE') {
    return {
      sessionId: params.sessionId ?? 'demo-session',
      nextHintLevel,
      usedFallbackDemo: true,
      assistantMessage: {
        id: `demo-${Date.now()}`,
        role: 'assistant',
        action: 'VISUALIZE',
        contentMarkdown:
          'Here is the interactive **Two Sum** trace on `[2, 7, 11, 15]` with target `9`. Use the step controls below to inspect pointers `i = 0` and `j = 1`:\n\n```ts\nfunction findPair(nums: number[], target: number) {\n  // Check complement: target - nums[i]\n  return [0, 1]; // 2 + 7 = 9\n}\n```',
        hintLevel: nextHintLevel,
        hintLevelLabel: label,
        visualizationPayload: TWO_SUM_DEMO_VISUALIZATION,
        createdAt: new Date().toISOString(),
      },
    };
  }

  return {
    sessionId: params.sessionId ?? 'demo-session',
    nextHintLevel,
    usedFallbackDemo: true,
    assistantMessage: {
      id: `demo-${Date.now()}`,
      role: 'assistant',
      action: params.action,
      contentMarkdown: `**Level ${nextHintLevel}/8 — ${label}**\n\nThink about what value you need to pair with the current element to hit the target. Could storing previously seen values speed up the lookup?\n\n\`\`\`ts\n// Try tracing with nums = [2, 7, 11, 15], target = 9\nconst seen = new Map<number, number>();\n\`\`\``,
      hintLevel: nextHintLevel,
      hintLevelLabel: label,
      solutionDisclosure: nextHintLevel === 8 && params.policyLevel === 'FULL',
      createdAt: new Date().toISOString(),
    },
  };
}

export async function sendAiCoachMessage(
  params: SendMessageParams,
): Promise<SendMessageResult> {
  if (!params.accessToken || !params.tenantId) {
    return buildLocalCoachFallback(params);
  }

  const baseUrl = `${getWebEnv().apiBaseUrl}/api/v1`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${params.accessToken}`,
    'x-tenant-id': params.tenantId,
  };

  try {
    let sessionId = params.sessionId;
    if (!sessionId) {
      const sessionRes = await fetch(`${baseUrl}/ai/sessions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          problemId: params.problemId,
          taskMode: params.taskMode,
          policyLevel: params.policyLevel,
        }),
      });
      if (!sessionRes.ok) {
        return buildLocalCoachFallback(params);
      }
      const sessionJson = (await sessionRes.json()) as { id: string };
      sessionId = sessionJson.id;
    }

    const msgRes = await fetch(`${baseUrl}/ai/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: params.action,
        message: params.message,
      }),
    });

    if (!msgRes.ok) {
      return buildLocalCoachFallback(params);
    }

    const data = (await msgRes.json()) as {
      session: { currentHintLevel: number };
      assistantMessage: AiChatMessage;
    };

    return {
      sessionId,
      nextHintLevel: data.session.currentHintLevel,
      assistantMessage: data.assistantMessage,
      usedFallbackDemo: false,
    };
  } catch {
    return buildLocalCoachFallback(params);
  }
}

export async function submitAiCoachFeedback(params: {
  messageId: string;
  helpful: boolean;
  tenantId?: string;
  accessToken?: string;
}): Promise<void> {
  if (!params.accessToken || !params.tenantId || params.messageId.startsWith('demo-')) {
    return;
  }

  const baseUrl = `${getWebEnv().apiBaseUrl}/api/v1`;
  await fetch(`${baseUrl}/ai/messages/${params.messageId}/feedback`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.accessToken}`,
      'x-tenant-id': params.tenantId,
    },
    body: JSON.stringify({ helpful: params.helpful }),
  }).catch(() => undefined);
}
