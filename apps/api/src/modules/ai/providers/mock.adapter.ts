import { Injectable } from '@nestjs/common';
import type { VisualizationPayload } from '../ai.schemas';
import type {
  AiCoachingContext,
  AiCoachingResponse,
  AiProviderPort,
} from './ai-provider.port';

@Injectable()
export class MockAiProviderAdapter implements AiProviderPort {
  generateCoachingResponse(
    ctx: AiCoachingContext,
  ): Promise<AiCoachingResponse> {
    if (ctx.action === 'VISUALIZE') {
      const visualizationPayload: VisualizationPayload = {
        type: 'ARRAY_POINTERS',
        title: 'Two Sum — Pointer Walk (Mock)',
        steps: [
          {
            stepNumber: 1,
            description: 'Start with i = 0 (value 2) and j = 1 (value 7). Target = 9.',
            array: [2, 7, 11, 15],
            pointers: [
              { name: 'i', index: 0, label: '2' },
              { name: 'j', index: 1, label: '7' },
            ],
            highlights: [0, 1],
            variables: { target: 9, sum: 9 },
          },
          {
            stepNumber: 2,
            description: '2 + 7 = 9 matches the target! Return indices [0, 1].',
            array: [2, 7, 11, 15],
            pointers: [
              { name: 'i', index: 0, label: 'match' },
              { name: 'j', index: 1, label: 'match' },
            ],
            highlights: [0, 1],
            variables: { target: 9, sum: 9, found: true },
          },
        ],
      };

      return Promise.resolve({
        replyMarkdown:
          'Here is a step-by-step visualization showing how indices `i = 0` and `j = 1` combine to reach the target `9`.',
        visualizationPayload,
        tokenUsage: { inputTokens: 48, outputTokens: 96, totalTokens: 144 },
        provider: 'mock',
        model: 'mock-coach-v1',
      });
    }

    const replyMarkdown = [
      `**[Mock AI Coach — ${ctx.action} | Level ${ctx.hintLevel}/8: ${ctx.hintLevelLabel}]**`,
      ctx.solutionDisclosure
        ? '> **Solution Disclosure:** Full solution is shown because task policy permits it.'
        : 'Try breaking the problem into the smallest sub-step you can verify on the public example first.',
    ].join('\n\n');

    return Promise.resolve({
      replyMarkdown,
      tokenUsage: { inputTokens: 42, outputTokens: 64, totalTokens: 106 },
      provider: 'mock',
      model: 'mock-coach-v1',
    });
  }
}
