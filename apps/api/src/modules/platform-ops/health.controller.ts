import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FirestoreNotConfiguredError } from '../../common/firestore/firestore.errors';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { RedisService } from '../../common/redis/redis.service';
import { Public } from '../identity-auth/decorators/auth.decorators';

export type DependencyHealthStatus = 'up' | 'down' | 'unconfigured';

export interface PlatformHealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  timestamp: string;
  checks: {
    firestore: DependencyHealthStatus;
    redis: 'up' | 'down';
  };
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Check API, Firestore, and Redis health' })
  @ApiOkResponse({ description: 'Health check result' })
  async getHealth(): Promise<PlatformHealthResponse> {
    const [firestoreStatus, redisUp] = await Promise.all([
      this.checkFirestore(),
      this.redis.ping(),
    ]);

    const redisStatus = redisUp ? 'up' : 'down';
    const isHealthy = firestoreStatus === 'up' && redisStatus === 'up';

    return {
      status: isHealthy ? 'ok' : 'degraded',
      service: 'fun-code-api',
      timestamp: new Date().toISOString(),
      checks: {
        firestore: firestoreStatus,
        redis: redisStatus,
      },
    };
  }

  private async checkFirestore(): Promise<DependencyHealthStatus> {
    try {
      const db = this.firestore.getDb();
      await db.listCollections();
      return 'up';
    } catch (error: unknown) {
      if (error instanceof FirestoreNotConfiguredError) {
        return 'unconfigured';
      }
      return 'down';
    }
  }
}
