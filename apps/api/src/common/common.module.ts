import { Global, Module } from '@nestjs/common';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { HttpExceptionFilter } from './filters/http-exception.filter';
import { FirestoreService } from './firestore/firestore.service';
import { RateLimitGuard } from './guards/rate-limit.guard';
import { IdempotencyInterceptor } from './interceptors/idempotency.interceptor';
import { RequestIdMiddleware } from './middleware/request-id.middleware';
import { EMAIL_PORT } from './ports/email.port';
import { LocalEmailAdapter } from './ports/local-email.adapter';
import { LocalStorageAdapter } from './ports/local-storage.adapter';
import { STORAGE_PORT } from './ports/storage.port';
import { RedisService } from './redis/redis.service';

@Global()
@Module({
  providers: [
    FirebaseAdminService,
    FirestoreService,
    RedisService,
    RequestIdMiddleware,
    HttpExceptionFilter,
    RateLimitGuard,
    IdempotencyInterceptor,
    {
      provide: STORAGE_PORT,
      useClass: LocalStorageAdapter,
    },
    {
      provide: EMAIL_PORT,
      useClass: LocalEmailAdapter,
    },
  ],
  exports: [
    FirebaseAdminService,
    FirestoreService,
    RedisService,
    RequestIdMiddleware,
    HttpExceptionFilter,
    RateLimitGuard,
    IdempotencyInterceptor,
    STORAGE_PORT,
    EMAIL_PORT,
  ],
})
export class CommonModule {}
