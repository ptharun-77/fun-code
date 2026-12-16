import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AppController } from './app.controller';
import { CommonModule } from './common/common.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { RateLimitGuard } from './common/guards/rate-limit.guard';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { AcademicsModule } from './modules/academics/academics.module';
import { AiModule } from './modules/ai/ai.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AssessmentModule } from './modules/assessment/assessment.module';
import { CertificatesModule } from './modules/certificates/certificates.module';
import { CommunicationModule } from './modules/communication/communication.module';
import { CompetitionModule } from './modules/competition/competition.module';
import { ContentModule } from './modules/content/content.module';
import { FirebaseAuthGuard } from './modules/identity-auth/guards/firebase-auth.guard';
import { TenantRbacGuard } from './modules/identity-auth/guards/tenant-rbac.guard';
import { IdentityAuthModule } from './modules/identity-auth/identity-auth.module';
import { IntelligenceModule } from './modules/intelligence/intelligence.module';
import { LearningModule } from './modules/learning/learning.module';
import { PlatformOpsModule } from './modules/platform-ops/platform-ops.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { QueueService } from './queue/queue.service';
import { RealtimeGateway } from './realtime/realtime.gateway';

@Module({
  imports: [
    CommonModule,
    PlatformOpsModule,
    IdentityAuthModule,
    TenantsModule,
    ContentModule,
    AcademicsModule,
    AiModule,
    LearningModule,
    AssessmentModule,
    CompetitionModule,
    CertificatesModule,
    CommunicationModule,
    IntelligenceModule,
    AnalyticsModule,
  ],
  controllers: [AppController],
  providers: [
    QueueService,
    RealtimeGateway,
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: FirebaseAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
    {
      provide: APP_GUARD,
      useClass: TenantRbacGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: IdempotencyInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
