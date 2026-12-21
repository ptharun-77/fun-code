import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { catchError, from, map, mergeMap, of, throwError, type Observable } from 'rxjs';
import { getApiEnv } from '../../config/env';
import { RedisService } from '../redis/redis.service';
import type { AppRequest } from '../types/request-context';

export interface IdempotencyOptions {
  required?: boolean;
  ttlSeconds?: number;
}

export const IDEMPOTENCY_OPTIONS_KEY = 'idempotency_options';

export const Idempotent = (options: IdempotencyOptions = {}): MethodDecorator =>
  SetMetadata(IDEMPOTENCY_OPTIONS_KEY, options);

interface CachedIdempotencyRecord {
  status: 'IN_PROGRESS' | 'COMPLETED';
  requestHash: string;
  statusCode?: number;
  body?: unknown;
}

const IN_PROGRESS_LOCK_TTL_SECONDS = 60;

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly redisService: RedisService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<AppRequest>();
    const response = context.switchToHttp().getResponse<Response>();

    if (request.method.toUpperCase() !== 'POST') {
      return next.handle();
    }

    const options: IdempotencyOptions | undefined =
      this.reflector.getAllAndOverride<IdempotencyOptions | undefined>(
        IDEMPOTENCY_OPTIONS_KEY,
        [context.getHandler(), context.getClass()],
      );

    const rawKey = request.header('idempotency-key')?.trim();

    if (!rawKey) {
      if (options?.required) {
        throw new BadRequestException({
          code: 'IDEMPOTENCY_KEY_REQUIRED',
          message: 'Idempotency-Key header is required for this mutation',
        });
      }
      return next.handle();
    }

    const scopeActor = request.auth?.uid ?? (request.ip || 'anonymous');
    const rawTenantParam = request.params['tenantId'];
    const paramTenant =
      typeof rawTenantParam === 'string'
        ? rawTenantParam
        : Array.isArray(rawTenantParam)
          ? rawTenantParam[0]
          : undefined;
    const scopeTenant =
      paramTenant ?? request.header('x-tenant-id') ?? 'global';
    const routePath = request.baseUrl + request.path;
    const contentType = request.header('content-type')?.toLowerCase() ?? '';
    const parsedFile = (request as AppRequest & { file?: unknown }).file;
    const parsedFiles = (request as AppRequest & { files?: unknown }).files;
    const hasParsedFiles = Boolean(parsedFile) || Boolean(parsedFiles);
    const isDeferredMultipart =
      contentType.includes('multipart/form-data') && !hasParsedFiles;

    const redisKey = `idem:${scopeTenant}:${scopeActor}:${routePath}:${rawKey}`;
    const requestHash = this.hashPayload(request.body, parsedFile, parsedFiles);
    const ttlSeconds =
      options?.ttlSeconds ?? getApiEnv().idempotencyTtlSeconds;

    return from(this.redisService.get(redisKey)).pipe(
      mergeMap((existing) => {
        if (!existing.available) {
          this.logger.warn(
            'Redis unavailable for idempotency check; proceeding safely',
          );
          return next.handle();
        }

        if (existing.value) {
          const parsed = this.parseRecord(existing.value);
          if (parsed?.status === 'IN_PROGRESS') {
            return throwError(
              () =>
                new ConflictException({
                  code: 'IDEMPOTENCY_IN_PROGRESS',
                  message:
                    'A request with this Idempotency-Key is currently in progress',
                }),
            );
          }

          if (!isDeferredMultipart && parsed?.status === 'COMPLETED') {
            if (parsed.requestHash !== requestHash) {
              return throwError(
                () =>
                  new ConflictException({
                    code: 'IDEMPOTENCY_KEY_CONFLICT',
                    message:
                      'Idempotency-Key was previously used with a different request payload',
                  }),
              );
            }

            response.setHeader('X-Idempotent-Replay', 'true');
            if (parsed.statusCode) {
              response.status(parsed.statusCode);
            }
            return of(parsed.body);
          }
        }

        const lockRecord: CachedIdempotencyRecord = {
          status: 'IN_PROGRESS',
          requestHash,
        };

        return from(
          this.redisService.setNx(
            redisKey,
            JSON.stringify(lockRecord),
            IN_PROGRESS_LOCK_TTL_SECONDS,
          ),
        ).pipe(
          mergeMap((lockResult) => {
            if (lockResult.available && !lockResult.acquired) {
              return throwError(
                () =>
                  new ConflictException({
                    code: 'IDEMPOTENCY_IN_PROGRESS',
                    message:
                      'A request with this Idempotency-Key is currently in progress',
                  }),
              );
            }

            return next.handle().pipe(
              mergeMap((body: unknown) => {
                // Multipart uploads parse file buffers downstream in FileInterceptor;
                // release the in-flight lock so handler-level payload hashing can replay or reject conflicts accurately.
                if (isDeferredMultipart) {
                  return from(this.redisService.del(redisKey)).pipe(
                    map(() => body),
                  );
                }
                const completed: CachedIdempotencyRecord = {
                  status: 'COMPLETED',
                  requestHash,
                  statusCode: response.statusCode,
                  body,
                };
                return from(
                  this.redisService.setEx(
                    redisKey,
                    JSON.stringify(completed),
                    ttlSeconds,
                  ),
                ).pipe(map(() => body));
              }),
              catchError((err: unknown) =>
                from(this.redisService.del(redisKey)).pipe(
                  mergeMap(() => throwError(() => err)),
                ),
              ),
            );
          }),
        );
      }),
    );
  }

  private summarizeFile(file: unknown): unknown {
    if (typeof file !== 'object' || file === null) {
      return null;
    }
    const f = file as {
      originalname?: unknown;
      mimetype?: unknown;
      size?: unknown;
      buffer?: unknown;
    };
    const sha256 = Buffer.isBuffer(f.buffer)
      ? createHash('sha256').update(f.buffer).digest('hex')
      : undefined;
    return {
      originalname: f.originalname,
      mimetype: f.mimetype,
      size: f.size,
      sha256,
    };
  }

  private hashPayload(
    body: unknown,
    file?: unknown,
    files?: unknown,
  ): string {
    const payload =
      file || files
        ? {
            body: body ?? {},
            ...(file ? { file: this.summarizeFile(file) } : {}),
            ...(files ? { files } : {}),
          }
        : (body ?? {});
    const serialized = JSON.stringify(payload);
    return createHash('sha256').update(serialized).digest('hex');
  }

  private parseRecord(raw: string): CachedIdempotencyRecord | null {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'status' in parsed &&
        'requestHash' in parsed
      ) {
        return parsed as CachedIdempotencyRecord;
      }
      return null;
    } catch {
      return null;
    }
  }
}
