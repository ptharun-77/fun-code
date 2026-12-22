import { Module } from '@nestjs/common';
import { AcademicsModule } from '../academics/academics.module';
import { IntelligenceModule } from '../intelligence/intelligence.module';
import {
  AnalyticsController,
  Student360Controller,
} from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [AcademicsModule, IntelligenceModule],
  controllers: [AnalyticsController, Student360Controller],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
