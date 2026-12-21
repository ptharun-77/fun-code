import { Module } from '@nestjs/common';
import { TenantsModule } from '../tenants/tenants.module';
import { AcademicsController } from './academics.controller';
import { AcademicsRepository } from './academics.repository';
import { AcademicsService } from './academics.service';

@Module({
  imports: [TenantsModule],
  controllers: [AcademicsController],
  providers: [AcademicsRepository, AcademicsService],
  exports: [AcademicsRepository, AcademicsService],
})
export class AcademicsModule {}
