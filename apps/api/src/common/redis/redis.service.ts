import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';
import { getApiEnv } from '../../config/env';

export interface RateLimitCounterResult {
  count: number;
  ttlSeconds: number;
  available: boolean;
}

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: IORedis;

  constructor() {
    const env = getApiEnv();
    this.client = new IORedis(env.redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 1000,
    });

    this.client.on('error', (error: Error) => {
      this.logger.warn(`Redis connection warning: ${error.message}`);
    });
  }

  private async ensureConnected(): Promise<boolean> {
    if (this.client.status === 'ready') {
      return true;
    }
    try {
      await this.client.connect();
      return true;
    } catch {
      return false;
    }
  }

  async ping(): Promise<boolean> {
    try {
      if (!(await this.ensureConnected())) {
        return false;
      }
      await this.client.ping();
      return true;
    } catch {
      return false;
    }
  }

  async incrementWithWindow(
    key: string,
    windowSeconds: number,
  ): Promise<RateLimitCounterResult> {
    try {
      if (!(await this.ensureConnected())) {
        return { count: 0, ttlSeconds: windowSeconds, available: false };
      }

      const count = await this.client.incr(key);
      if (count === 1) {
        await this.client.expire(key, windowSeconds);
        return { count, ttlSeconds: windowSeconds, available: true };
      }
      const ttl = await this.client.ttl(key);
      if (ttl < 0) {
        await this.client.expire(key, windowSeconds);
      }
      return {
        count,
        ttlSeconds: ttl > 0 ? ttl : windowSeconds,
        available: true,
      };
    } catch {
      return { count: 0, ttlSeconds: windowSeconds, available: false };
    }
  }

  async get(key: string): Promise<{ value: string | null; available: boolean }> {
    try {
      if (!(await this.ensureConnected())) {
        return { value: null, available: false };
      }
      const value = await this.client.get(key);
      return { value, available: true };
    } catch {
      return { value: null, available: false };
    }
  }

  async setNx(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<{ acquired: boolean; available: boolean }> {
    try {
      if (!(await this.ensureConnected())) {
        return { acquired: false, available: false };
      }
      const result = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
      return { acquired: result === 'OK', available: true };
    } catch {
      return { acquired: false, available: false };
    }
  }

  async setEx(
    key: string,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    try {
      if (!(await this.ensureConnected())) {
        return false;
      }
      await this.client.set(key, value, 'EX', ttlSeconds);
      return true;
    } catch {
      return false;
    }
  }

  async del(key: string): Promise<void> {
    try {
      if (this.client.status === 'ready') {
        await this.client.del(key);
      }
    } catch {
      // Safe no-op on Redis error
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      if (this.client.status !== 'end') {
        await this.client.quit();
      }
    } catch {
      this.client.disconnect();
    }
  }
}
