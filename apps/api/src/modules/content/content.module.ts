import { Module } from '@nestjs/common';
import { ProblemsController } from './problems.controller';
import { ProblemsRepository } from './problems.repository';
import { ProblemsService } from './problems.service';

@Module({
  controllers: [ProblemsController],
  providers: [ProblemsRepository, ProblemsService],
  exports: [ProblemsRepository, ProblemsService],
})
export class ContentModule {}
