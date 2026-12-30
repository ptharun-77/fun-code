import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export type RateLimitRouteClass = 'auth' | 'submit' | 'ai' | 'default';

export interface RateLimitRuleConfig {
  limit: number;
  windowSeconds: number;
}

export interface ApiEnvConfig {
  port: number;
  corsOrigin: string;
  redisUrl: string;
  firebaseProjectId: string;
  firebaseClientEmail: string;
  firebasePrivateKey: string;
  firebaseStorageBucket: string;
  storageAdapter: string;
  emailAdapter: string;
  idempotencyTtlSeconds: number;
  rateLimits: Record<RateLimitRouteClass, RateLimitRuleConfig>;
}

let defaultEnvLoaded = false;

/**
 * Loads the nearest `.env` file into `process.env` using Node's built-in
 * `process.loadEnvFile` without overwriting variables already set in the environment.
 */
export function loadApiEnvFile(candidatePaths?: readonly string[]): boolean {
  if (!candidatePaths && defaultEnvLoaded) {
    return false;
  }
  if (!candidatePaths) {
    defaultEnvLoaded = true;
  }

  if (typeof process.loadEnvFile !== 'function') {
    return false;
  }

  const paths = candidatePaths ?? [
    resolve(process.cwd(), '.env'),
    resolve(__dirname, '..', '..', '.env'),
  ];

  for (const envPath of paths) {
    if (existsSync(envPath)) {
      process.loadEnvFile(envPath);
      return true;
    }
  }

  return false;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function getApiEnv(): ApiEnvConfig {
  return {
    port: parsePositiveInt(process.env['PORT'], 3001),
    corsOrigin: process.env['CORS_ORIGIN'] ?? 'http://localhost:5174',
    redisUrl: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    firebaseProjectId: process.env['FIREBASE_PROJECT_ID']?.trim() ?? '',
    firebaseClientEmail: process.env['FIREBASE_CLIENT_EMAIL']?.trim() ?? '',
    firebasePrivateKey: process.env['FIREBASE_PRIVATE_KEY']?.trim() ?? '',
    firebaseStorageBucket: process.env['FIREBASE_STORAGE_BUCKET']?.trim() ?? '',
    storageAdapter: process.env['STORAGE_ADAPTER'] ?? 'local',
    emailAdapter: process.env['EMAIL_ADAPTER'] ?? 'console',
    idempotencyTtlSeconds: parsePositiveInt(
      process.env['IDEMPOTENCY_TTL_SECONDS'],
      86400,
    ),
    rateLimits: {
      auth: {
        limit: parsePositiveInt(process.env['RATE_LIMIT_AUTH_MAX'], 20),
        windowSeconds: parsePositiveInt(
          process.env['RATE_LIMIT_AUTH_WINDOW_SEC'],
          60,
        ),
      },
      submit: {
        limit: parsePositiveInt(process.env['RATE_LIMIT_SUBMIT_MAX'], 30),
        windowSeconds: parsePositiveInt(
          process.env['RATE_LIMIT_SUBMIT_WINDOW_SEC'],
          60,
        ),
      },
      ai: {
        limit: parsePositiveInt(process.env['RATE_LIMIT_AI_MAX'], 15),
        windowSeconds: parsePositiveInt(
          process.env['RATE_LIMIT_AI_WINDOW_SEC'],
          60,
        ),
      },
      default: {
        limit: parsePositiveInt(process.env['RATE_LIMIT_DEFAULT_MAX'], 120),
        windowSeconds: parsePositiveInt(
          process.env['RATE_LIMIT_DEFAULT_WINDOW_SEC'],
          60,
        ),
      },
    },
  };
}
