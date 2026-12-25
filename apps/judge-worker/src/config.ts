export interface JudgeWorkerConfig {
  redisUrl: string;
  concurrency: number;
  runConcurrency: number;
  submitConcurrency: number;
  perTenantMaxConcurrent: number;
  dockerSocket: string;
  dockerBin: string;
  defaultTimeoutMs: number;
  defaultMemoryLimitMb: number;
  maxOutputBytes: number;
  firebaseProjectId: string;
  mockSandbox: boolean;
  outboxRelayIntervalMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function getJudgeWorkerConfig(): JudgeWorkerConfig {
  const nodeEnv = process.env['NODE_ENV'] ?? 'development';
  const mockSandbox = process.env['MOCK_SANDBOX'] === 'true';

  if (mockSandbox && nodeEnv === 'production') {
    throw new Error(
      'MOCK_SANDBOX=true is strictly forbidden when NODE_ENV=production',
    );
  }

  return {
    redisUrl: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    concurrency: parsePositiveInt(process.env['JUDGE_CONCURRENCY'], 2),
    runConcurrency: parsePositiveInt(process.env['JUDGE_RUN_CONCURRENCY'], 2),
    submitConcurrency: parsePositiveInt(
      process.env['JUDGE_SUBMIT_CONCURRENCY'],
      2,
    ),
    perTenantMaxConcurrent: parsePositiveInt(
      process.env['JUDGE_TENANT_MAX_CONCURRENT'],
      2,
    ),
    dockerSocket: process.env['DOCKER_HOST'] ?? '/var/run/docker.sock',
    dockerBin: process.env['DOCKER_BIN'] ?? 'docker',
    defaultTimeoutMs: parsePositiveInt(process.env['JUDGE_TIMEOUT_MS'], 5000),
    defaultMemoryLimitMb: parsePositiveInt(
      process.env['JUDGE_MEMORY_LIMIT_MB'],
      128,
    ),
    maxOutputBytes: 64 * 1024,
    firebaseProjectId: process.env['FIREBASE_PROJECT_ID'] ?? '',
    mockSandbox,
    outboxRelayIntervalMs:
      process.env['JUDGE_OUTBOX_RELAY_INTERVAL_MS'] === '0'
        ? 0
        : parsePositiveInt(
            process.env['JUDGE_OUTBOX_RELAY_INTERVAL_MS'],
            30_000,
          ),
  };
}
