import { Global, Module } from '@nestjs/common';
import { type ApiEnvConfig, getApiEnv } from '../config/env';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { HttpExceptionFilter } from './filters/http-exception.filter';
import { FirestoreService } from './firestore/firestore.service';
import { RateLimitGuard } from './guards/rate-limit.guard';
import { IdempotencyInterceptor } from './interceptors/idempotency.interceptor';
import { RequestIdMiddleware } from './middleware/request-id.middleware';
import { EMAIL_PORT, type EmailPort } from './ports/email.port';
import { FirebaseStorageAdapter } from './ports/firebase-storage.adapter';
import { LocalEmailAdapter } from './ports/local-email.adapter';
import { LocalStorageAdapter } from './ports/local-storage.adapter';
import { STORAGE_PORT, type StoragePort } from './ports/storage.port';
import { RedisService } from './redis/redis.service';

export function createStoragePort(
  env: Pick<
    ApiEnvConfig,
    'storageAdapter' | 'firebaseStorageBucket'
  > = getApiEnv(),
  firebaseAdmin: FirebaseAdminService = new FirebaseAdminService(),
): StoragePort {
  const adapter = env.storageAdapter.trim().toLowerCase();
  if (adapter === 'local') {
    const rawLocalDir = process.env['STORAGE_LOCAL_DIR'];
    if (rawLocalDir !== undefined && rawLocalDir.trim().length === 0) {
      throw new Error(
        'Invalid STORAGE_LOCAL_DIR: must be a non-empty path when provided',
      );
    }
    return new LocalStorageAdapter();
  }

  if (adapter === 'firebase') {
    const bucket = env.firebaseStorageBucket.trim();
    if (!bucket) {
      throw new Error(
        'FIREBASE_STORAGE_BUCKET is required when STORAGE_ADAPTER=firebase',
      );
    }
    return new FirebaseStorageAdapter(firebaseAdmin, bucket);
  }

  throw new Error(
    `Unsupported STORAGE_ADAPTER="${env.storageAdapter}" in API. Supported adapters: local, firebase.`,
  );
}

export function createEmailPort(
  env: Pick<ApiEnvConfig, 'emailAdapter'> = getApiEnv(),
): EmailPort {
  const adapter = env.emailAdapter.trim().toLowerCase();
  if (adapter === 'console' || adapter === 'local') {
    return new LocalEmailAdapter();
  }

  throw new Error(
    `Unsupported EMAIL_ADAPTER="${env.emailAdapter}" in API. Supported adapters: console, local.`,
  );
}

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
      inject: [FirebaseAdminService],
      useFactory: (firebaseAdmin: FirebaseAdminService): StoragePort =>
        createStoragePort(getApiEnv(), firebaseAdmin),
    },
    {
      provide: EMAIL_PORT,
      useFactory: (): EmailPort => createEmailPort(),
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
