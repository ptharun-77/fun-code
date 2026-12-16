export interface JudgeWorkerConfig {
  redisUrl: string;
  concurrency: number;
  dockerSocket: string;
  defaultTimeoutMs: number;
  defaultMemoryLimitMb: number;
}

export function getJudgeWorkerConfig(): JudgeWorkerConfig {
  const concurrency = Number(process.env['JUDGE_CONCURRENCY'] ?? '2');
  const defaultTimeoutMs = Number(process.env['JUDGE_TIMEOUT_MS'] ?? '5000');
  const defaultMemoryLimitMb = Number(
    process.env['JUDGE_MEMORY_LIMIT_MB'] ?? '128',
  );

  return {
    redisUrl: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    concurrency: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 2,
    dockerSocket: process.env['DOCKER_HOST'] ?? '/var/run/docker.sock',
    defaultTimeoutMs:
      Number.isFinite(defaultTimeoutMs) && defaultTimeoutMs > 0
        ? defaultTimeoutMs
        : 5000,
    defaultMemoryLimitMb:
      Number.isFinite(defaultMemoryLimitMb) && defaultMemoryLimitMb > 0
        ? defaultMemoryLimitMb
        : 128,
  };
}
