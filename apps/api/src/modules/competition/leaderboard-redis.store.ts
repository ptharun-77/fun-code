import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';
import { getApiEnv } from '../../config/env';

export interface RankedScoreEntry {
  userId: string;
  score: number;
  rank: number;
}

@Injectable()
export class LeaderboardRedisStore implements OnModuleDestroy {
  private readonly logger = new Logger(LeaderboardRedisStore.name);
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
      this.logger.warn(`Leaderboard Redis warning: ${error.message}`);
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

  async zadd(
    key: string,
    score: number,
    member: string,
  ): Promise<{ available: boolean; rank: number | null }> {
    try {
      if (!(await this.ensureConnected())) {
        return { available: false, rank: null };
      }
      await this.client.zadd(key, score, member);
      const zeroRank = await this.client.zrevrank(key, member);
      return {
        available: true,
        rank: zeroRank === null ? null : zeroRank + 1,
      };
    } catch {
      return { available: false, rank: null };
    }
  }

  async zrevrangeWithScores(
    key: string,
    start: number,
    stop: number,
  ): Promise<{ available: boolean; entries: RankedScoreEntry[] }> {
    try {
      if (!(await this.ensureConnected())) {
        return { available: false, entries: [] };
      }
      const raw = await this.client.zrevrange(key, start, stop, 'WITHSCORES');
      const entries: RankedScoreEntry[] = [];
      for (let i = 0; i < raw.length; i += 2) {
        const userId = raw[i];
        const scoreStr = raw[i + 1];
        if (userId !== undefined && scoreStr !== undefined) {
          entries.push({
            userId,
            score: Number(scoreStr),
            rank: start + Math.floor(i / 2) + 1,
          });
        }
      }
      return { available: true, entries };
    } catch {
      return { available: false, entries: [] };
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
