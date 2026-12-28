import type {
  AiActionType,
  AiTaskMode,
  VisualizationPayload,
} from '../ai.schemas';

export const AI_PROVIDER_PORT = Symbol('AI_PROVIDER_PORT');

export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AiCoachingContext {
  tenantId: string;
  userId: string;
  sessionId: string;
  action: AiActionType;
  taskMode: AiTaskMode;
  hintLevel: number;
  hintLevelLabel: string;
  solutionDisclosure: boolean;
  systemInstruction: string;
  sanitizedUserPrompt: string;
}

export interface AiCoachingResponse {
  replyMarkdown: string;
  visualizationPayload?: VisualizationPayload;
  tokenUsage: AiTokenUsage;
  provider: string;
  model: string;
}

export interface AiProviderPort {
  generateCoachingResponse(ctx: AiCoachingContext): Promise<AiCoachingResponse>;
}
