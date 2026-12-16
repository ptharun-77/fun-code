import { Module } from '@nestjs/common';
import { TenantQuotaService } from './tenant-quota.service';
import { TenantsController } from './tenants.controller';
import { TenantsRepository } from './tenants.repository';
import { TenantsService } from './tenants.service';

@Module({
  controllers: [TenantsController],
  providers: [TenantsRepository, TenantQuotaService, TenantsService],
  exports: [TenantsRepository, TenantQuotaService, TenantsService],
})
export class TenantsModule {}
