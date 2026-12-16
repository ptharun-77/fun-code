import { type ArgumentsHost, BadRequestException, type CallHandler, ConflictException, type ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ZodError, z } from 'zod';
import { TenantIsolationError } from '../firestore/firestore.errors';
import { HttpExceptionFilter } from '../filters/http-exception.filter';
import { RATE_LIMIT_CLASS_KEY, RateLimitGuard } from '../guards/rate-limit.guard';
import {
  IDEMPOTENCY_OPTIONS_KEY,
  IdempotencyInterceptor,
} from '../interceptors/idempotency.interceptor';
import type { RedisService } from '../redis/redis.service';

function createMockExecutionContext(params: {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  uid?: string;
  tenantId?: string;
  path?: string;
}): {
  context: ExecutionContext;
  responseHeaders: Record<string, string>;
  statusCodeRef: { value: number };
} {
  const responseHeaders: Record<string, string> = {};
  const statusCodeRef = { value: 201 };
  const headersLower: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.headers ?? {})) {
    headersLower[k.toLowerCase()] = v;
  }

  const request = {
    method: params.method ?? 'POST',
    ip: '127.0.0.1',
    baseUrl: '/api/v1',
    path: params.path ?? '/submissions',
    params: params.tenantId ? { tenantId: params.tenantId } : {},
    body: params.body ?? {},
    requestId: 'req-test-1',
    auth: params.uid ? { uid: params.uid } : undefined,
    header: (name: string) => headersLower[name.toLowerCase()],
  };

  const response = {
    get statusCode() {
      return statusCodeRef.value;
    },
    setHeader: (name: string, val: string) => {
      responseHeaders[name] = val;
    },
    status: (code: number) => {
      statusCodeRef.value = code;
      return response;
    },
  };

  class DummyController {
    handle(): void {}
  }

  const context = {
    getType: () => 'http',
    getHandler: () => () => undefined,
    getClass: () => DummyController,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;

  return { context, responseHeaders, statusCodeRef };
}

describe('RateLimitGuard, IdempotencyInterceptor, and HttpExceptionFilter', () => {
  it('enforces route-class rate limits and fails safely when Redis is unavailable', async () => {
    const reflector = {
      getAllAndOverride: vi.fn((key: string) =>
        key === RATE_LIMIT_CLASS_KEY ? 'auth' : undefined,
      ),
    } as unknown as Reflector;

    let counter = 0;
    const redisAvailable = {
      incrementWithWindow: vi.fn(() => {
        counter += 1;
        return Promise.resolve({
          count: counter,
          ttlSeconds: 60,
          available: true,
        });
      }),
    } as unknown as RedisService;

    const guard = new RateLimitGuard(reflector, redisAvailable);
    const { context, responseHeaders } = createMockExecutionContext({
      uid: 'user-1',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(responseHeaders['X-RateLimit-Limit']).toBe('20');
    expect(responseHeaders['X-RateLimit-Remaining']).toBe('19');

    counter = 20;
    await expect(guard.canActivate(context)).rejects.toThrow(HttpException);

    // Fail-safe when Redis is down
    const redisDown = {
      incrementWithWindow: vi.fn(() =>
        Promise.resolve({ count: 0, ttlSeconds: 60, available: false }),
      ),
    } as unknown as RedisService;
    const safeGuard = new RateLimitGuard(reflector, redisDown);
    await expect(safeGuard.canActivate(context)).resolves.toBe(true);
  });

  it('enforces Idempotency-Key replay, payload conflict, and safe Redis fallback', async () => {
    const store = new Map<string, string>();
    const delMock = vi.fn((key: string) => {
      store.delete(key);
      return Promise.resolve();
    });
    const redisMock = {
      get: vi.fn((key: string) =>
        Promise.resolve({ value: store.get(key) ?? null, available: true }),
      ),
      setNx: vi.fn((key: string, value: string) => {
        if (store.has(key)) {
          return Promise.resolve({ acquired: false, available: true });
        }
        store.set(key, value);
        return Promise.resolve({ acquired: true, available: true });
      }),
      setEx: vi.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve(true);
      }),
      del: delMock,
    } as unknown as RedisService;

    const reflector = {
      getAllAndOverride: vi.fn((key: string) =>
        key === IDEMPOTENCY_OPTIONS_KEY ? { required: true } : undefined,
      ),
    } as unknown as Reflector;

    const interceptor = new IdempotencyInterceptor(reflector, redisMock);

    // Missing required key
    const missingKeyCtx = createMockExecutionContext({
      method: 'POST',
      body: { a: 1 },
    });
    expect(() =>
      interceptor.intercept(missingKeyCtx.context, {
        handle: () => of({ ok: true }),
      }),
    ).toThrow(BadRequestException);

    // First execution stores result
    const firstCtx = createMockExecutionContext({
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-abc' },
      body: { code: 'print(1)' },
      uid: 'u1',
      tenantId: 't1',
    });
    const handleMock = vi.fn(() => of({ id: 'sub-1' }));
    const handler: CallHandler = { handle: handleMock };
    const firstRes = await lastValueFrom(
      interceptor.intercept(firstCtx.context, handler),
    );
    expect(firstRes).toEqual({ id: 'sub-1' });
    expect(handleMock).toHaveBeenCalledTimes(1);

    // Replay returns cached body without calling handler again
    const replayCtx = createMockExecutionContext({
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-abc' },
      body: { code: 'print(1)' },
      uid: 'u1',
      tenantId: 't1',
    });
    const replayRes = await lastValueFrom(
      interceptor.intercept(replayCtx.context, handler),
    );
    expect(replayRes).toEqual({ id: 'sub-1' });
    expect(replayCtx.responseHeaders['X-Idempotent-Replay']).toBe('true');
    expect(handleMock).toHaveBeenCalledTimes(1);

    // Reusing key with different payload throws ConflictException
    const conflictCtx = createMockExecutionContext({
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-abc' },
      body: { code: 'print(2)' },
      uid: 'u1',
      tenantId: 't1',
    });
    await expect(
      lastValueFrom(interceptor.intercept(conflictCtx.context, handler)),
    ).rejects.toThrow(ConflictException);

    // Error cleans up lock so caller can retry
    const errCtx = createMockExecutionContext({
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-err' },
      body: { x: 1 },
      uid: 'u1',
      tenantId: 't1',
    });
    await expect(
      lastValueFrom(
        interceptor.intercept(errCtx.context, {
          handle: () => throwError(() => new Error('boom')),
        }),
      ),
    ).rejects.toThrow('boom');
    expect(delMock).toHaveBeenCalled();

    // Redis down fails safely
    const downRedis = {
      get: vi.fn(() => Promise.resolve({ value: null, available: false })),
    } as unknown as RedisService;
    const safeInterceptor = new IdempotencyInterceptor(reflector, downRedis);
    const downCtx = createMockExecutionContext({
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-down' },
      body: { x: 1 },
    });
    const safeRes = await lastValueFrom(
      safeInterceptor.intercept(downCtx.context, {
        handle: () => of({ ok: 'fallback' }),
      }),
    );
    expect(safeRes).toEqual({ ok: 'fallback' });
  });

  it('formats errors into the exact SRS error envelope', () => {
    const filter = new HttpExceptionFilter();
    let sentStatus = 0;
    let sentBody: unknown;

    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ requestId: 'req-xyz' }),
        getResponse: () => ({
          status: (code: number) => {
            sentStatus = code;
            return {
              json: (body: unknown) => {
                sentBody = body;
              },
            };
          },
        }),
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new TenantIsolationError('Cross-tenant denied'), host);
    expect(sentStatus).toBe(HttpStatus.FORBIDDEN);
    expect(sentBody).toEqual({
      code: 'TENANT_ISOLATION_VIOLATION',
      message: 'Cross-tenant denied',
      details: {},
      requestId: 'req-xyz',
    });

    try {
      z.object({ count: z.number() }).parse({ count: 'bad' });
    } catch (err) {
      expect(err).toBeInstanceOf(ZodError);
      filter.catch(err, host);
    }
    expect(sentStatus).toBe(HttpStatus.BAD_REQUEST);
    expect((sentBody as { code: string; requestId: string }).code).toBe(
      'VALIDATION_ERROR',
    );
    expect((sentBody as { requestId: string }).requestId).toBe('req-xyz');
  });
});
