import type { Job } from 'bullmq';
import * as admin from 'firebase-admin';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { sanitizeErrorMessage } from './error-sanitizer.js';

export interface DeadLetterEntry {
  id: string;
  queueName: string;
  jobId: string;
  jobName: string;
  tenantId: string;
  correlationId: string;
  attemptsMade: number;
  maxAttempts: number;
  errorMessage: string;
  immutable: true;
  occurredAt: string;
}

export interface DeadLetterLogger {
  error(message: string): void;
}

export interface DeadLetterRecoveryResult {
  recoveredCount: number;
  remainingCount: number;
}

function isValidDeadLetterEntry(value: unknown): value is DeadLetterEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj['id'] === 'string' &&
    typeof obj['queueName'] === 'string' &&
    typeof obj['jobId'] === 'string' &&
    typeof obj['jobName'] === 'string' &&
    typeof obj['tenantId'] === 'string' &&
    typeof obj['correlationId'] === 'string' &&
    typeof obj['attemptsMade'] === 'number' &&
    typeof obj['maxAttempts'] === 'number' &&
    typeof obj['errorMessage'] === 'string' &&
    obj['immutable'] === true &&
    typeof obj['occurredAt'] === 'string'
  );
}

export class DeadLetterService {
  private readonly pendingEntries = new Map<string, DeadLetterEntry>();

  constructor(
    private readonly getDb: () => admin.firestore.Firestore,
    private readonly logger: DeadLetterLogger = console,
    private readonly spoolDir?: string,
  ) {}

  async recordIfFinalFailure(
    queueName: string,
    job: Job<unknown> | undefined,
    error: unknown,
  ): Promise<DeadLetterEntry | null> {
    if (!job) {
      this.logger.error(
        JSON.stringify({
          event: 'BACKGROUND_JOB_FAILED_UNKNOWN_JOB',
          queueName,
          errorMessage: sanitizeErrorMessage(error),
          occurredAt: new Date().toISOString(),
        }),
      );
      return null;
    }

    const maxAttempts = job.opts.attempts ?? 3;
    const isFinalFailure = job.attemptsMade >= maxAttempts;

    if (!isFinalFailure) {
      return null;
    }

    const rawData =
      typeof job.data === 'object' && job.data !== null
        ? (job.data as Record<string, unknown>)
        : {};

    const tenantId =
      typeof rawData['tenantId'] === 'string' && rawData['tenantId'].trim()
        ? rawData['tenantId'].trim()
        : 'unknown';
    const correlationId =
      typeof rawData['correlationId'] === 'string' &&
      rawData['correlationId'].trim()
        ? rawData['correlationId'].trim()
        : 'unknown';
    const jobId = job.id ?? 'unknown';
    const occurredAt = new Date().toISOString();
    const docId = createHash('sha256')
      .update(`${queueName}:${jobId}`)
      .digest('hex');

    const entry: DeadLetterEntry = {
      id: docId,
      queueName,
      jobId,
      jobName: job.name,
      tenantId,
      correlationId,
      attemptsMade: job.attemptsMade,
      maxAttempts,
      errorMessage: sanitizeErrorMessage(error),
      immutable: true,
      occurredAt,
    };

    this.logger.error(
      JSON.stringify({
        event: 'BACKGROUND_JOB_DEAD_LETTERED',
        ...entry,
      }),
    );

    try {
      await this.persistCreateOnly(entry);
    } catch (persistErr: unknown) {
      await this.spoolForRecovery(entry);
      this.logger.error(
        JSON.stringify({
          event: 'DEAD_LETTER_PERSIST_SPOOLED',
          queueName,
          jobId,
          docId,
          errorMessage: sanitizeErrorMessage(persistErr),
          occurredAt: new Date().toISOString(),
        }),
      );
    }

    return entry;
  }

  async recoverPendingDeadLetters(): Promise<DeadLetterRecoveryResult> {
    await this.loadSpoolFiles();
    if (this.pendingEntries.size === 0) {
      return { recoveredCount: 0, remainingCount: 0 };
    }

    let recoveredCount = 0;
    for (const entry of Array.from(this.pendingEntries.values())) {
      try {
        await this.persistCreateOnly(entry);
        this.pendingEntries.delete(entry.id);
        await this.removeSpoolFile(entry.id);
        recoveredCount += 1;
      } catch (err: unknown) {
        this.logger.error(
          JSON.stringify({
            event: 'DEAD_LETTER_RECOVERY_FAILED',
            docId: entry.id,
            queueName: entry.queueName,
            errorMessage: sanitizeErrorMessage(err),
            occurredAt: new Date().toISOString(),
          }),
        );
      }
    }

    return {
      recoveredCount,
      remainingCount: this.pendingEntries.size,
    };
  }

  getPendingCount(): number {
    return this.pendingEntries.size;
  }

  private async persistCreateOnly(entry: DeadLetterEntry): Promise<void> {
    const db = this.getDb();
    const ref = db.collection('deadLetterJobs').doc(entry.id);
    const serverTs = admin.firestore.FieldValue.serverTimestamp();
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists) {
        return;
      }
      tx.set(ref, {
        ...entry,
        createdAt: serverTs,
      });
    });
  }

  private async spoolForRecovery(entry: DeadLetterEntry): Promise<void> {
    this.pendingEntries.set(entry.id, entry);
    if (!this.spoolDir) {
      return;
    }

    try {
      await mkdir(this.spoolDir, { recursive: true });
      const filePath = path.join(this.spoolDir, `${entry.id}.json`);
      await writeFile(filePath, JSON.stringify(entry), 'utf8');
    } catch (spoolErr: unknown) {
      this.logger.error(
        JSON.stringify({
          event: 'DEAD_LETTER_SPOOL_WRITE_FAILED',
          docId: entry.id,
          errorMessage: sanitizeErrorMessage(spoolErr),
          occurredAt: new Date().toISOString(),
        }),
      );
    }
  }

  private async loadSpoolFiles(): Promise<void> {
    if (!this.spoolDir) {
      return;
    }

    let entries: string[];
    try {
      entries = await readdir(this.spoolDir);
    } catch {
      return;
    }

    for (const fileName of entries) {
      if (!fileName.endsWith('.json')) {
        continue;
      }
      const filePath = path.join(this.spoolDir, fileName);
      try {
        const rawText = await readFile(filePath, 'utf8');
        const parsed: unknown = JSON.parse(rawText);
        if (isValidDeadLetterEntry(parsed) && !this.pendingEntries.has(parsed.id)) {
          this.pendingEntries.set(parsed.id, {
            ...parsed,
            errorMessage: sanitizeErrorMessage(parsed.errorMessage),
          });
        }
      } catch {
        // Ignore corrupt/partial spool files without throwing
      }
    }
  }

  private async removeSpoolFile(docId: string): Promise<void> {
    if (!this.spoolDir) {
      return;
    }
    await rm(path.join(this.spoolDir, `${docId}.json`), { force: true }).catch(
      () => undefined,
    );
  }
}
