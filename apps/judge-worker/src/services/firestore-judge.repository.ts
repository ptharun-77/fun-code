import {
  type CheckerConfig,
  type ProblemVersion,
  type Submission,
  SubmissionStatus,
  type SubmissionTestcaseResult,
  type TestSuite,
  Verdict,
} from '@fun-code/contracts';
import * as admin from 'firebase-admin';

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
}

export interface PersistSubmissionOutcomeResult {
  newlyFinalized: boolean;
  completedAt: string;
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
    const completedAt = new Date().toISOString();
    const serverTs = admin.firestore.FieldValue.serverTimestamp();

    return db.runTransaction(async (tx) => {
      const subSnap = await tx.get(submissionRef);
      if (!subSnap.exists) {
        throw new Error(`Submission "${input.submissionId}" was not found`);
      }

      const data = subSnap.data() as Record<string, unknown>;
      if (data['tenantId'] !== input.tenantId) {
        throw new Error(
          `Tenant isolation violation while persisting "${input.submissionId}"`,
        );
      }

      // Idempotency guard: do not re-persist or re-emit growthEvents if already finalized for this run
      if (
        data['status'] === SubmissionStatus.COMPLETED &&
        data['growthEventEnqueued'] === true &&
        data['queuedAt'] === input.queuedAt
      ) {
        return {
          newlyFinalized: false,
          completedAt:
            typeof data['completedAt'] === 'string'
              ? data['completedAt']
              : completedAt,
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
        growthEventEnqueued: true,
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

      return {
        newlyFinalized: true,
        completedAt,
      };
    });
  }
}
