import { Module } from '@nestjs/common';
import { AcademicsModule } from '../academics/academics.module';
import { GrowthScoreService } from './growth-score.service';
import { IntelligenceController } from './intelligence.controller';
import { IntelligenceService } from './intelligence.service';
import { RecommendationService } from './recommendation.service';

@Module({
  imports: [AcademicsModule],
  controllers: [IntelligenceController],
  providers: [GrowthScoreService, RecommendationService, IntelligenceService],
  exports: [GrowthScoreService, RecommendationService, IntelligenceService],
})
export class IntelligenceModule {}
