import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { getApiEnv, type RateLimitRouteClass } from '../../config/env';
import { RedisService } from '../redis/redis.service';
import type { AppRequest } from '../types/request-context';

export const RATE_LIMIT_CLASS_KEY = 'rate_limit_route_class';

export const RateLimit = (routeClass: RateLimitRouteClass): MethodDecorator & ClassDecorator =>
  SetMetadata(RATE_LIMIT_CLASS_KEY, routeClass);

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly redisService: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const request = context.switchToHttp().getRequest<AppRequest>();
    const response = context.switchToHttp().getResponse<Response>();

    const routeClass =
      this.reflector.getAllAndOverride<RateLimitRouteClass | undefined>(
        RATE_LIMIT_CLASS_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? 'default';

    const rule = getApiEnv().rateLimits[routeClass];
    const identity = request.auth?.uid ?? (request.ip || 'anonymous');
    const key = `rl:${routeClass}:${identity}`;

    const result = await this.redisService.incrementWithWindow(
      key,
      rule.windowSeconds,
    );

    if (!result.available) {
      this.logger.warn(
        `Redis unavailable for rate limiting (${routeClass}); failing safely`,
      );
      return true;
    }

    const remaining = Math.max(0, rule.limit - result.count);
    response.setHeader('X-RateLimit-Limit', String(rule.limit));
    response.setHeader('X-RateLimit-Remaining', String(remaining));
    response.setHeader('X-RateLimit-Reset', String(result.ttlSeconds));

    if (result.count > rule.limit) {
      throw new HttpException(
        {
          code: 'RATE_LIMIT_EXCEEDED',
          message: `Too many requests for ${routeClass} rate limit class`,
          details: {
            routeClass,
            limit: rule.limit,
            retryAfterSeconds: result.ttlSeconds,
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
