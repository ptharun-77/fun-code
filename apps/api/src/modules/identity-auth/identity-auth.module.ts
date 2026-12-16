import { Module } from '@nestjs/common';
import { FirebaseAuthGuard } from './guards/firebase-auth.guard';
import { TenantRbacGuard } from './guards/tenant-rbac.guard';
import { IdentityAuthController } from './identity-auth.controller';
import { IdentityAuthService } from './identity-auth.service';

@Module({
  controllers: [IdentityAuthController],
  providers: [FirebaseAuthGuard, TenantRbacGuard, IdentityAuthService],
  exports: [FirebaseAuthGuard, TenantRbacGuard, IdentityAuthService],
})
export class IdentityAuthModule {}
