import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  type VisualizationPayload,
  visualizationPayloadSchema,
} from '../ai.schemas';
import type {
  AiCoachingContext,
  AiCoachingResponse,
  AiProviderPort,
} from './ai-provider.port';

const DEFAULT_GEMINI_MODEL = 'gemini-helium';
const DEPRECATED_MODEL_PREFIXES = ['gemini-2.5-', 'gemini-2.0-', 'gemini-1.5-'];
const GEMINI_INTERACTIONS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1/interactions';

interface GeminiInteractionResponse {
  id?: string;
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
    }>;
  }>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_tokens?: number;
  };
}

export function resolveGeminiModel(rawModel: string | undefined): {
  model: string;
  substitutedFrom?: string;
} {
  const trimmed = rawModel?.trim();
  if (!trimmed) {
    return { model: DEFAULT_GEMINI_MODEL };
  }
  const isDeprecated = DEPRECATED_MODEL_PREFIXES.some((prefix) =>
    trimmed.startsWith(prefix),
  );
  if (isDeprecated) {
    return { model: DEFAULT_GEMINI_MODEL, substitutedFrom: trimmed };
  }
  return { model: trimmed };
}

@Injectable()
export class GeminiAdapter implements AiProviderPort {
  private readonly logger = new Logger(GeminiAdapter.name);
  private readonly model: string;

  constructor() {
    const resolved = resolveGeminiModel(process.env['GEMINI_MODEL']);
    this.model = resolved.model;
    if (resolved.substitutedFrom) {
      this.logger.warn(
        `Model "${resolved.substitutedFrom}" is deprecated; substituting "${resolved.model}".`,
      );
    }
  }

  async generateCoachingResponse(
    ctx: AiCoachingContext,
  ): Promise<AiCoachingResponse> {
    const apiKey = process.env['GEMINI_API_KEY']?.trim();
    if (!apiKey) {
      throw new ServiceUnavailableException({
        code: 'AI_PROVIDER_NOT_CONFIGURED',
        message:
          'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in apps/api/.env or set AI_PROVIDER=mock for tests.',
      });
    }

    const requestBody: Record<string, unknown> = {
      model: this.model,
      system_instruction: ctx.systemInstruction,
      input: ctx.sanitizedUserPrompt,
      store: false,
    };

    const response = await fetch(GEMINI_INTERACTIONS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      this.logger.warn(
        `Gemini API request failed with status ${response.status} (tenant=${ctx.tenantId}, action=${ctx.action})`,
      );
      throw new ServiceUnavailableException({
        code: 'AI_PROVIDER_ERROR',
        message: `AI provider returned HTTP ${response.status}`,
        details: {
          provider: 'gemini',
          status: response.status,
          hint: errorText.slice(0, 200),
        },
      });
    }

    const data = (await response.json()) as GeminiInteractionResponse;
    const rawText = this.extractOutputText(data);
    const visualizationPayload =
      ctx.action === 'VISUALIZE'
        ? this.tryParseVisualizationPayload(rawText)
        : undefined;

    const inputTokens = Number(data.usage?.total_input_tokens ?? 0);
    const outputTokens = Number(data.usage?.total_output_tokens ?? 0);
    const totalTokens = Number(
      data.usage?.total_tokens ?? inputTokens + outputTokens,
    );

    return {
      replyMarkdown: rawText,
      visualizationPayload,
      tokenUsage: {
        inputTokens,
        outputTokens,
        totalTokens,
      },
      provider: 'gemini',
      model: this.model,
    };
  }

  private extractOutputText(data: GeminiInteractionResponse): string {
    const steps = data.steps ?? [];
    const outputParts: string[] = [];
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      const step = steps[i];
      if (step?.type === 'model_output') {
        const textParts = (step.content ?? [])
          .filter((item) => item.type === 'text' && typeof item.text === 'string')
          .map((item) => item.text as string);
        if (textParts.length > 0) {
          outputParts.unshift(...textParts);
        }
      } else if (outputParts.length > 0) {
        break;
      }
    }
    return outputParts.join('\n').trim() || 'I could not generate a coaching response right now. Please try again.';
  }

  private tryParseVisualizationPayload(
    rawText: string,
  ): VisualizationPayload | undefined {
    const jsonBlockMatch = rawText.match(/```json\s*([\s\S]*?)```/i);
    const candidate = jsonBlockMatch?.[1]?.trim() ?? rawText.trim();
    try {
      const parsed: unknown = JSON.parse(candidate);
      const validated = visualizationPayloadSchema.safeParse(parsed);
      return validated.success ? validated.data : undefined;
    } catch {
      return undefined;
    }
  }
}
