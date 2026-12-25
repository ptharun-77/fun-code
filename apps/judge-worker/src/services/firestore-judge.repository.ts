import {
  type CheckerConfig,
  type GrowthEventJobPayload,
  type ProblemVersion,
  type Submission,
  SubmissionStatus,
  type SubmissionTestcaseResult,
  type TestSuite,
  Verdict,
} from '@fun-code/contracts';
import { growthEventJobSchema } from '@fun-code/validation';
import * as admin from 'firebase-admin';
import type { GrowthEventPublisher } from './growth-events.publisher.js';

const DEFAULT_GROWTH_OUTBOX_LEASE_MS = 30_000;

export function buildGrowthOutboxId(
  tenantId: string,
  submissionId: string,
): string {
  return `growth-${tenantId}-${submissionId}`;
}

export interface JudgeExecutionContext {
  submission: Submission;
  problemVersion: ProblemVersion;
  testSuite: TestSuite;
}

export interface PersistSubmissionOutcomeInput {
  submissionId: string;
  tenantId: string;
  queuedAt: string;
  verdict: Verdict;
  score: number;
  passedCount: number;
  totalCount: number;
  runtimeMs: number;
  memoryKb: number;
  compileOutput?: string;
  errorMessage?: string;
  testcaseResults: Array<Omit<SubmissionTestcaseResult, 'createdAt' | 'updatedAt'>>;
  mode?: 'run' | 'submit';
  userId?: string;
  problemId?: string;
  problemVersionId?: string;
  languageId?: string;
}

export interface PersistSubmissionOutcomeResult {
  newlyFinalized: boolean;
  completedAt: string;
  growthOutboxId?: string;
  pendingGrowthEvent?: GrowthEventJobPayload;
}

export interface PendingGrowthOutboxItem {
  outboxId: string;
  payload: GrowthEventJobPayload;
}

export interface JudgeRepository {
  loadExecutionContext(params: {
    tenantId: string;
    submissionId: string;
    problemVersionId: string;
    testSuiteId?: string;
  }): Promise<JudgeExecutionContext>;

  persistOutcomeIdempotently(
    input: PersistSubmissionOutcomeInput,
  ): Promise<PersistSubmissionOutcomeResult>;

  getPendingGrowthOutbox?(
    tenantId: string,
    submissionId: string,
  ): Promise<PendingGrowthOutboxItem | null>;

  markGrowthEventPublished?(input: {
    outboxId: string;
    tenantId: string;
    submissionId: string;
  }): Promise<void>;

  recordGrowthEventPublishError?(input: {
    outboxId: string;
    errorMessage: string;
  }): Promise<void>;
}

/**
 * Worker-exclusive Firebase Admin SDK repository.
 * Firebase credentials remain strictly in the trusted judge worker process
 * and are never exposed to student execution containers.
 */
export class FirestoreJudgeRepository implements JudgeRepository {
  private db: admin.firestore.Firestore | null = null;

  constructor(private readonly firebaseProjectId: string) {}

  private getDb(): admin.firestore.Firestore {
    if (this.db) {
      return this.db;
    }

    let app: admin.app.App;
    if (admin.apps.length > 0 && admin.apps[0]) {
      app = admin.apps[0];
    } else {
      app = admin.initializeApp(
        this.firebaseProjectId ? { projectId: this.firebaseProjectId } : {},
      );
    }

    this.db = admin.firestore(app);
    return this.db;
  }

  async loadExecutionContext(params: {
    tenantId: string;
    submissionId: string;
    problemVersionId: string;
    testSuiteId?: string;
  }): Promise<JudgeExecutionContext> {
    const db = this.getDb();

    const submissionSnap = await db
      .collection('submissions')
      .doc(params.submissionId)
      .get();

    if (!submissionSnap.exists) {
      throw new Error(`Submission "${params.submissionId}" was not found`);
    }

    const subData = submissionSnap.data() as Record<string, unknown>;
    if (subData['tenantId'] !== params.tenantId) {
      throw new Error(
        `Tenant isolation violation for submission "${params.submissionId}"`,
      );
    }

    const problemId =
      typeof subData['problemId'] === 'string' ? subData['problemId'] : '';

    let versionSnap = problemId
      ? await db
          .collection('problems')
          .doc(problemId)
          .collection('versions')
          .doc(params.problemVersionId)
          .get()
      : null;
    if (!versionSnap || !versionSnap.exists) {
      versionSnap = await db
        .collection('problemVersions')
        .doc(params.problemVersionId)
        .get();
    }

    if (!versionSnap.exists) {
      throw new Error(
        `ProblemVersion "${params.problemVersionId}" was not found`,
      );
    }

    const verData = versionSnap.data() as Record<string, unknown>;

    let suiteSnap: admin.firestore.DocumentSnapshot | undefined;
    if (problemId) {
      const subSuitesCol = db
        .collection('problems')
        .doc(problemId)
        .collection('testSuites');
      if (params.testSuiteId) {
        const candidate = await subSuitesCol.doc(params.testSuiteId).get();
        if (candidate.exists) {
          suiteSnap = candidate;
        }
      } else {
        const byVersion = await subSuitesCol
          .where('problemVersionId', '==', params.problemVersionId)
          .limit(1)
          .get();
        suiteSnap = byVersion.docs[0];
        if (!suiteSnap) {
          const fallbackAny = await subSuitesCol.limit(1).get();
          suiteSnap = fallbackAny.docs[0];
        }
      }
    }

    if (!suiteSnap || !suiteSnap.exists) {
      if (params.testSuiteId) {
        const candidate = await db
          .collection('testSuites')
          .doc(params.testSuiteId)
          .get();
        if (candidate.exists) {
          suiteSnap = candidate;
        }
      } else {
        const querySnap = await db
          .collection('testSuites')
          .where('problemVersionId', '==', params.problemVersionId)
          .limit(1)
          .get();
        suiteSnap = querySnap.docs[0];
      }
    }

    if (!suiteSnap || !suiteSnap.exists) {
      throw new Error(
        `Server-only TestSuite not found for problemVersion "${params.problemVersionId}"`,
      );
    }

    const suiteData = suiteSnap.data() as Record<string, unknown>;
    if (
      suiteData['tenantId'] !== params.tenantId &&
      verData['tenantId'] !== suiteData['tenantId']
    ) {
      throw new Error(
        `Tenant mismatch for TestSuite "${suiteSnap.id}"`,
      );
    }

    const submission: Submission = {
      ...(subData as unknown as Submission),
      id: submissionSnap.id,
      tenantId: params.tenantId,
    };

    const problemVersion: ProblemVersion = {
      ...(verData as unknown as ProblemVersion),
      id: versionSnap.id,
      checkerConfig: verData['checkerConfig'] as CheckerConfig | undefined,
    };

    const testSuite: TestSuite = {
      ...(suiteData as unknown as TestSuite),
      id: suiteSnap.id,
      serverOnly: true,
    };

    return { submission, problemVersion, testSuite };
  }

  async persistOutcomeIdempotently(
    input: PersistSubmissionOutcomeInput,
  ): Promise<PersistSubmissionOutcomeResult> {
    const db = this.getDb();
    const submissionRef = db.collection('submissions').doc(input.submissionId);
    const outboxId = buildGrowthOutboxId(input.tenantId, input.submissionId);
    const outboxRef = db.collection('growthEventsOutbox').doc(outboxId);
    const completedAt = new Date().toISOString();
    const serverTs = admin.firestore.FieldValue.serverTimestamp();

    return db.runTransaction(async (tx) => {
      const [subSnap, outboxSnap] = await Promise.all([
        tx.get(submissionRef),
        tx.get(outboxRef),
      ]);
      if (!subSnap.exists) {
        throw new Error(`Submission "${input.submissionId}" was not found`);
      }

      const data = subSnap.data() as Record<string, unknown>;
      if (data['tenantId'] !== input.tenantId) {
        throw new Error(
          `Tenant isolation violation while persisting "${input.submissionId}"`,
        );
      }

      const buildSubmitGrowthPayload = (
        resolvedCompletedAt: string,
      ): GrowthEventJobPayload | undefined => {
        if (input.mode !== 'submit') {
          return undefined;
        }
        const userId =
          input.userId ??
          (typeof data['userId'] === 'string' ? data['userId'] : '');
        const problemId =
          input.problemId ??
          (typeof data['problemId'] === 'string' ? data['problemId'] : '');
        const problemVersionId =
          input.problemVersionId ??
          (typeof data['problemVersionId'] === 'string'
            ? data['problemVersionId']
            : '');
        const language =
          input.languageId ??
          (typeof data['languageId'] === 'string'
            ? data['languageId']
            : undefined);
        if (!userId || !problemId || !problemVersionId) {
          return undefined;
        }
        return growthEventJobSchema.parse({
          submissionId: input.submissionId,
          tenantId: input.tenantId,
          userId,
          problemId,
          problemVersionId,
          verdict: input.verdict,
          score: input.score,
          passedCount: input.passedCount,
          totalCount: input.totalCount,
          completedAt: resolvedCompletedAt,
          idempotencyKey: outboxId,
          eventType: 'submission.completed',
          ...(language ? { language } : {}),
        });
      };

      // Idempotency guard: never re-run finalization writes for an already-completed submission.
      // If a durable growth outbox entry is still PENDING from a prior BullMQ outage, return it for relay.
      if (
        data['status'] === SubmissionStatus.COMPLETED &&
        data['queuedAt'] === input.queuedAt
      ) {
        const existingCompletedAt =
          typeof data['completedAt'] === 'string'
            ? data['completedAt']
            : completedAt;

        if (outboxSnap.exists) {
          const outboxData = outboxSnap.data() ?? {};
          if (outboxData['status'] !== 'COMPLETED' && outboxData['payload']) {
            const pendingPayload = growthEventJobSchema.parse(
              outboxData['payload'],
            );
            return {
              newlyFinalized: false,
              completedAt: existingCompletedAt,
              growthOutboxId: outboxId,
              pendingGrowthEvent: pendingPayload,
            };
          }
          return {
            newlyFinalized: false,
            completedAt: existingCompletedAt,
          };
        }

        if (data['growthEventEnqueued'] === true) {
          return {
            newlyFinalized: false,
            completedAt: existingCompletedAt,
          };
        }

        const recoveredPayload = buildSubmitGrowthPayload(existingCompletedAt);
        if (recoveredPayload) {
          tx.set(outboxRef, {
            id: outboxId,
            tenantId: input.tenantId,
            submissionId: input.submissionId,
            status: 'PENDING',
            attempts: 0,
            payload: recoveredPayload,
            createdAt: serverTs,
            updatedAt: serverTs,
          });
          return {
            newlyFinalized: false,
            completedAt: existingCompletedAt,
            growthOutboxId: outboxId,
            pendingGrowthEvent: recoveredPayload,
          };
        }

        return {
          newlyFinalized: false,
          completedAt: existingCompletedAt,
        };
      }

      for (const tcResult of input.testcaseResults) {
        const resultRef = submissionRef
          .collection('results')
          .doc(tcResult.id);
        tx.set(resultRef, {
          ...tcResult,
          createdAt: serverTs,
          updatedAt: serverTs,
        });
      }

      const growthPayload = buildSubmitGrowthPayload(completedAt);

      const summaryPatch: Record<string, unknown> = {
        status: SubmissionStatus.COMPLETED,
        verdict: input.verdict,
        score: input.score,
        passedCount: input.passedCount,
        passedTestCount: input.passedCount,
        totalCount: input.totalCount,
        totalTestCount: input.totalCount,
        runtimeMs: input.runtimeMs,
        executionTimeMs: input.runtimeMs,
        memoryKb: input.memoryKb,
        memoryUsedKb: input.memoryKb,
        growthEventEnqueued: false,
        completedAt,
        updatedAt: serverTs,
      };

      if (input.compileOutput !== undefined) {
        summaryPatch['compileOutput'] = input.compileOutput;
      }
      if (input.errorMessage !== undefined) {
        summaryPatch['errorMessage'] = input.errorMessage;
      }

      tx.update(submissionRef, summaryPatch);

      if (growthPayload) {
        tx.set(outboxRef, {
          id: outboxId,
          tenantId: input.tenantId,
          submissionId: input.submissionId,
          status: 'PENDING',
          attempts: 0,
          payload: growthPayload,
          createdAt: serverTs,
          updatedAt: serverTs,
        });
      }

      return {
        newlyFinalized: true,
        completedAt,
        ...(growthPayload
          ? {
              growthOutboxId: outboxId,
              pendingGrowthEvent: growthPayload,
            }
          : {}),
      };
    });
  }

  async getPendingGrowthOutbox(
    tenantId: string,
    submissionId: string,
  ): Promise<PendingGrowthOutboxItem | null> {
    const db = this.getDb();
    const outboxId = buildGrowthOutboxId(tenantId, submissionId);
    const snap = await db.collection('growthEventsOutbox').doc(outboxId).get();
    if (!snap.exists) {
      return null;
    }
    const data = snap.data() ?? {};
    if (data['status'] === 'COMPLETED' || !data['payload']) {
      return null;
    }
    return {
      outboxId,
      payload: growthEventJobSchema.parse(data['payload']),
    };
  }

  async markGrowthEventPublished(input: {
    outboxId: string;
    tenantId: string;
    submissionId: string;
  }): Promise<void> {
    const db = this.getDb();
    const outboxRef = db.collection('growthEventsOutbox').doc(input.outboxId);
    const submissionRef = db.collection('submissions').doc(input.submissionId);
    const serverTs = admin.firestore.FieldValue.serverTimestamp();
    const publishedAt = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const [outboxSnap, subSnap] = await Promise.all([
        tx.get(outboxRef),
        tx.get(submissionRef),
      ]);
      if (outboxSnap.exists) {
        tx.set(
          outboxRef,
          {
            status: 'COMPLETED',
            publishedAt,
            updatedAt: serverTs,
          },
          { merge: true },
        );
      }
      if (subSnap.exists) {
        const subData = subSnap.data() ?? {};
        if (subData['tenantId'] === input.tenantId) {
          tx.update(submissionRef, {
            growthEventEnqueued: true,
            updatedAt: serverTs,
          });
        }
      }
    });
  }

  async recordGrowthEventPublishError(input: {
    outboxId: string;
    errorMessage: string;
  }): Promise<void> {
    const db = this.getDb();
    const outboxRef = db.collection('growthEventsOutbox').doc(input.outboxId);
    const serverTs = admin.firestore.FieldValue.serverTimestamp();

    await db.runTransaction(async (tx) => {
      const outboxSnap = await tx.get(outboxRef);
      if (!outboxSnap.exists) {
        return;
      }
      const data = outboxSnap.data() ?? {};
      if (data['status'] === 'COMPLETED') {
        return;
      }
      tx.set(
        outboxRef,
        {
          status: 'PENDING',
          attempts: Number(data['attempts'] ?? 0) + 1,
          lastError: input.errorMessage.slice(0, 500),
          relayLeaseExpiresAtMs: 0,
          updatedAt: serverTs,
        },
        { merge: true },
      );
    });
  }

  async relayPendingGrowthOutbox(
    publisher: GrowthEventPublisher,
    opts?: { limit?: number; leaseMs?: number; now?: () => Date },
  ): Promise<number> {
    const db = this.getDb();
    const limit = opts?.limit ?? 25;
    const leaseMs = opts?.leaseMs ?? DEFAULT_GROWTH_OUTBOX_LEASE_MS;
    const nowFn = opts?.now ?? (() => new Date());

    const pendingSnap = await db
      .collection('growthEventsOutbox')
      .where('status', '==', 'PENDING')
      .limit(limit)
      .get();

    let relayed = 0;

    for (const doc of pendingSnap.docs) {
      const outboxId = doc.id;
      const outboxRef = db.collection('growthEventsOutbox').doc(outboxId);

      const claimed = await db.runTransaction<{
        tenantId: string;
        submissionId: string;
        payload: GrowthEventJobPayload;
      } | null>(async (tx) => {
        const snap = await tx.get(outboxRef);
        if (!snap.exists) {
          return null;
        }
        const data = snap.data() ?? {};
        if (data['status'] === 'COMPLETED' || !data['payload']) {
          return null;
        }
        const nowMs = nowFn().getTime();
        const leaseExpiresAtMs = Number(data['relayLeaseExpiresAtMs'] ?? 0);
        if (leaseExpiresAtMs > nowMs) {
          return null;
        }
        const payload = growthEventJobSchema.parse(data['payload']);
        tx.set(
          outboxRef,
          {
            relayLeaseExpiresAtMs: nowMs + leaseMs,
            attempts: Number(data['attempts'] ?? 0) + 1,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        return {
          tenantId: payload.tenantId,
          submissionId: payload.submissionId,
          payload,
        };
      });

      if (!claimed) {
        continue;
      }

      try {
        await publisher.enqueueGrowthEvent(claimed.payload);
        await this.markGrowthEventPublished({
          outboxId,
          tenantId: claimed.tenantId,
          submissionId: claimed.submissionId,
        });
        relayed += 1;
      } catch (err: unknown) {
        await this.recordGrowthEventPublishError({
          outboxId,
          errorMessage:
            err instanceof Error ? err.message : 'Growth outbox relay failed',
        });
      }
    }

    return relayed;
  }
}
