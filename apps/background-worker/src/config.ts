export interface BackgroundWorkerConfig {
  redisUrl: string;
  concurrency: number;
  storageAdapter: string;
  storageLocalDir: string;
  firebaseProjectId: string;
  firebaseStorageBucket: string;
  emailAdapter: string;
  emailFrom: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  shutdownTimeoutMs: number;
  recoveryIntervalMs: number;
  deadLetterSpoolDir: string;
  rosterMaxBytes: number;
  rosterMaxRows: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function getBackgroundWorkerConfig(): BackgroundWorkerConfig {
  const storageLocalDir = process.env['STORAGE_LOCAL_DIR'] ?? './.local-storage';
  const rawRecoveryInterval = process.env['BG_RECOVERY_INTERVAL_MS'];
  const parsedRecovery =
    rawRecoveryInterval === '0'
      ? 0
      : parsePositiveInt(rawRecoveryInterval, 30_000);

  return {
    redisUrl: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    concurrency: parsePositiveInt(process.env['BG_CONCURRENCY'], 4),
    storageAdapter: process.env['STORAGE_ADAPTER'] ?? 'local',
    storageLocalDir,
    firebaseProjectId: process.env['FIREBASE_PROJECT_ID'] ?? '',
    firebaseStorageBucket: process.env['FIREBASE_STORAGE_BUCKET'] ?? '',
    emailAdapter: process.env['EMAIL_ADAPTER'] ?? 'console',
    emailFrom: process.env['EMAIL_FROM'] ?? 'noreply@funcode.local',
    smtpHost: process.env['SMTP_HOST'] ?? '',
    smtpPort: parsePositiveInt(process.env['SMTP_PORT'], 587),
    smtpSecure: process.env['SMTP_SECURE'] === 'true',
    smtpUser: process.env['SMTP_USER'] ?? '',
    smtpPass: process.env['SMTP_PASS'] ?? '',
    shutdownTimeoutMs: parsePositiveInt(
      process.env['BG_SHUTDOWN_TIMEOUT_MS'],
      10_000,
    ),
    recoveryIntervalMs: parsedRecovery,
    deadLetterSpoolDir:
      process.env['DEAD_LETTER_SPOOL_DIR'] ??
      `${storageLocalDir}/dead-letter-spool`,
    rosterMaxBytes: parsePositiveInt(
      process.env['ROSTER_IMPORT_MAX_BYTES'],
      5_242_880,
    ),
    rosterMaxRows: parsePositiveInt(process.env['ROSTER_IMPORT_MAX_ROWS'], 1000),
  };
}
