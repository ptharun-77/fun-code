import { Global, Module } from '@nestjs/common';
import { AuditLogService } from './audit-log.service';
import { AuditLogsController } from './audit-logs.controller';
import { HealthController } from './health.controller';
import { UsageMeteringService } from './usage-metering.service';

@Global()
@Module({
  controllers: [HealthController, AuditLogsController],
  providers: [AuditLogService, UsageMeteringService],
  exports: [AuditLogService, UsageMeteringService],
})
export class PlatformOpsModule {}
