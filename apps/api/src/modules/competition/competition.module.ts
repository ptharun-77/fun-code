import { Module } from '@nestjs/common';
import { CompetitionController } from './competition.controller';
import { CompetitionService } from './competition.service';
import { LeaderboardRedisStore } from './leaderboard-redis.store';

@Module({
  controllers: [CompetitionController],
  providers: [LeaderboardRedisStore, CompetitionService],
  exports: [CompetitionService],
})
export class CompetitionModule {}
