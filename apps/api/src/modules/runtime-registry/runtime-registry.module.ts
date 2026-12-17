import { Module } from '@nestjs/common';
import { RuntimeRegistryController } from './runtime-registry.controller';
import { RuntimeRegistryService } from './runtime-registry.service';

@Module({
  controllers: [RuntimeRegistryController],
  providers: [RuntimeRegistryService],
  exports: [RuntimeRegistryService],
})
export class RuntimeRegistryModule {}
