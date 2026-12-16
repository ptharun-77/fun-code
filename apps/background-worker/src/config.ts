export interface BackgroundWorkerConfig {
  redisUrl: string;
  concurrency: number;
  storageAdapter: string;
  emailAdapter: string;
}

export function getBackgroundWorkerConfig(): BackgroundWorkerConfig {
  const concurrency = Number(process.env['BG_CONCURRENCY'] ?? '4');

  return {
    redisUrl: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    concurrency: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 4,
    storageAdapter: process.env['STORAGE_ADAPTER'] ?? 'local',
    emailAdapter: process.env['EMAIL_ADAPTER'] ?? 'console',
  };
}
