import { Module } from '@nestjs/common';
import { TenantsModule } from '../tenants/tenants.module';
import { AiSignalsService } from './ai-signals.service';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AiPolicyService } from './policy/ai-policy.service';
import { AI_PROVIDER_PORT } from './providers/ai-provider.port';
import { GeminiAdapter } from './providers/gemini.adapter';
import { MockAiProviderAdapter } from './providers/mock.adapter';

@Module({
  imports: [TenantsModule],
  controllers: [AiController],
  providers: [
    AiPolicyService,
    AiSignalsService,
    AiService,
    GeminiAdapter,
    MockAiProviderAdapter,
    {
      provide: AI_PROVIDER_PORT,
      inject: [GeminiAdapter, MockAiProviderAdapter],
      useFactory: (
        geminiAdapter: GeminiAdapter,
        mockAdapter: MockAiProviderAdapter,
      ) => {
        const provider = process.env['AI_PROVIDER']?.trim().toLowerCase();
        return provider === 'mock' ? mockAdapter : geminiAdapter;
      },
    },
  ],
  exports: [AiService, AiPolicyService, AiSignalsService],
})
export class AiModule {}
