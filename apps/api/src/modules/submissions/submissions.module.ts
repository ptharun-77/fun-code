import { Module } from '@nestjs/common';
import { RuntimeRegistryModule } from '../runtime-registry/runtime-registry.module';
import { TenantsModule } from '../tenants/tenants.module';
import { SubmissionQueueService } from './submission-queue.service';
import { SubmissionsController } from './submissions.controller';
import { SubmissionsRepository } from './submissions.repository';
import { SubmissionsService } from './submissions.service';

@Module({
  imports: [RuntimeRegistryModule, TenantsModule],
  controllers: [SubmissionsController],
  providers: [
    SubmissionsRepository,
    SubmissionQueueService,
    SubmissionsService,
  ],
  exports: [
    SubmissionsRepository,
    SubmissionQueueService,
    SubmissionsService,
  ],
})
export class SubmissionsModule {}
