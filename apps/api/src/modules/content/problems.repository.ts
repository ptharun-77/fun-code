import {
  type CursorPaginationResult,
  DifficultyLevel,
  ProblemStatus,
  ProblemVisibility,
  type Problem,
  type ProblemVersion,
  type TestSuite,
} from '@fun-code/contracts';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type * as admin from 'firebase-admin';
import {
  decodePaginationCursor,
  encodePaginationCursor,
} from '../../common/firestore/base.repository';
import {
  EntityNotFoundError,
  InvalidCursorError,
} from '../../common/firestore/firestore.errors';
import { FirestoreService } from '../../common/firestore/firestore.service';

export interface ListProblemsRepoFilter {
  cursor?: string;
  limit: number;
  statuses?: ProblemStatus[];
  difficulty?: DifficultyLevel;
  includeAllTenants?: boolean;
  accessibleTenantIds?: string[];
  publicOnly?: boolean;
  predicate?: (problem: Problem) => boolean;
}

@Injectable()
export class ProblemsRepository {
  private readonly collectionName = 'problems';

  constructor(@Inject(FirestoreService) private readonly firestore: FirestoreService) {}

  private problemsCol(): admin.firestore.CollectionReference {
    return this.firestore.collection(this.collectionName);
  }

  private versionsCol(problemId: string): admin.firestore.CollectionReference {
    return this.problemsCol().doc(problemId).collection('versions');
  }

  private testSuitesCol(problemId: string): admin.firestore.CollectionReference {
    return this.problemsCol().doc(problemId).collection('testSuites');
  }

  private mapProblem(snap: admin.firestore.DocumentSnapshot): Problem {
    const data = snap.data();
    if (!data) {
      throw new EntityNotFoundError(this.collectionName, snap.id);
    }

    return {
      ...data,
      id: snap.id,
      tags: Array.isArray(data['tags']) ? (data['tags'] as string[]) : [],
      skills: Array.isArray(data['skills']) ? (data['skills'] as string[]) : [],
      supportedLanguages: Array.isArray(data['supportedLanguages'])
        ? (data['supportedLanguages'] as string[])
        : [],
      submissionsCount:
        typeof data['submissionsCount'] === 'number'
          ? data['submissionsCount']
          : 0,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    } as Problem;
  }

  private mapVersion(
    problemId: string,
    snap: admin.firestore.DocumentSnapshot,
  ): ProblemVersion {
    const data = snap.data();
    if (!data) {
      throw new EntityNotFoundError(`problems/${problemId}/versions`, snap.id);
    }

    return {
      ...data,
      id: snap.id,
      problemId,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    } as ProblemVersion;
  }

  private mapTestSuite(
    problemId: string,
    snap: admin.firestore.DocumentSnapshot,
  ): TestSuite {
    const data = snap.data();
    if (!data) {
      throw new EntityNotFoundError(`problems/${problemId}/testSuites`, snap.id);
    }

    return {
      ...data,
      id: snap.id,
      problemId,
      serverOnly: true,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    } as TestSuite;
  }

  private stripUndefined(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      if (v !== undefined) {
        out[k] = v;
      }
    }
    return out;
  }

  async findById(problemId: string): Promise<Problem | null> {
    const trimmed = problemId.trim();
    if (!trimmed || trimmed.includes('/')) {
      return null;
    }
    const snap = await this.problemsCol().doc(trimmed).get();
    if (!snap.exists) {
      return null;
    }
    const problem = this.mapProblem(snap);
    return problem.deletedAt ? null : problem;
  }

  async findBySlug(slug: string): Promise<Problem | null> {
    const trimmed = slug.trim().toLowerCase();
    if (!trimmed) {
      return null;
    }
    const snap = await this.problemsCol()
      .where('slug', '==', trimmed)
      .limit(5)
      .get();

    for (const doc of snap.docs) {
      const problem = this.mapProblem(doc);
      if (!problem.deletedAt) {
        return problem;
      }
    }
    return null;
  }

  async findBySlugOrId(slugOrId: string): Promise<Problem | null> {
    const byId = await this.findById(slugOrId);
    if (byId) {
      return byId;
    }
    return this.findBySlug(slugOrId);
  }

  async getNextProblemNumber(): Promise<number> {
    const snap = await this.problemsCol().get();
    let maxNum = 0;
    for (const doc of snap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const num = data['problemNumber'];
      if (typeof num === 'number' && Number.isFinite(num) && num > maxNum) {
        maxNum = num;
      }
    }
    return maxNum + 1;
  }

  async listProblems(
    options: ListProblemsRepoFilter,
  ): Promise<CursorPaginationResult<Problem>> {
    const limit = Math.min(Math.max(options.limit, 1), 100);
    const batchSize = Math.min(Math.max(limit * 3, 50), 200);

    const baseQuery: admin.firestore.Query = this.problemsCol().orderBy(
      'createdAt',
      'desc',
    );

    let cursorSnap: admin.firestore.DocumentSnapshot | null = null;
    if (options.cursor) {
      const decoded = decodePaginationCursor(options.cursor);
      const snap = await this.problemsCol().doc(decoded.id).get();
      if (!snap.exists) {
        throw new InvalidCursorError('Cursor target problem does not exist');
      }
      cursorSnap = snap;
    }

    const matched: Problem[] = [];
    let currentCursor = cursorSnap;
    let exhausted = false;

    while (matched.length < limit + 1 && !exhausted) {
      let query = baseQuery;
      if (currentCursor) {
        query = query.startAfter(currentCursor);
      }

      const snap = await query.limit(batchSize).get();
      if (snap.docs.length === 0) {
        exhausted = true;
        break;
      }

      for (const doc of snap.docs) {
        const problem = this.mapProblem(doc);
        if (problem.deletedAt) {
          continue;
        }
        if (options.statuses && !options.statuses.includes(problem.status)) {
          continue;
        }
        if (options.difficulty && problem.difficulty !== options.difficulty) {
          continue;
        }
        if (options.publicOnly) {
          const isPublic =
            problem.isPublic &&
            problem.visibility === ProblemVisibility.PUBLIC &&
            problem.status === ProblemStatus.PUBLISHED;
          if (!isPublic) {
            continue;
          }
        } else if (!options.includeAllTenants) {
          const isPublicPublished =
            problem.isPublic &&
            problem.visibility === ProblemVisibility.PUBLIC &&
            problem.status === ProblemStatus.PUBLISHED;
          const allowedTenant =
            options.accessibleTenantIds?.includes(problem.tenantId) ?? false;
          if (!isPublicPublished && !allowedTenant) {
            continue;
          }
        }
        if (options.predicate && !options.predicate(problem)) {
          continue;
        }
        matched.push(problem);
        if (matched.length >= limit + 1) {
          break;
        }
      }

      if (snap.docs.length < batchSize) {
        exhausted = true;
      } else {
        currentCursor = snap.docs[snap.docs.length - 1] ?? null;
      }
    }

    const hasMore = matched.length > limit;
    const items = hasMore ? matched.slice(0, limit) : matched;
    const lastItem = items[items.length - 1];

    return {
      items,
      nextCursor:
        hasMore && lastItem ? encodePaginationCursor(lastItem.id) : null,
      hasMore,
    };
  }

  async createProblem(
    problemInput: Omit<Problem, 'id' | 'createdAt' | 'updatedAt'>,
    versionInput?: Omit<
      ProblemVersion,
      'id' | 'problemId' | 'versionNumber' | 'createdAt' | 'updatedAt'
    >,
    explicitProblemId?: string,
  ): Promise<{ problem: Problem; version?: ProblemVersion }> {
    const existingBySlug = await this.findBySlug(problemInput.slug);
    if (existingBySlug) {
      throw new ConflictException({
        code: 'PROBLEM_SLUG_CONFLICT',
        message: `A problem with slug "${problemInput.slug}" already exists`,
      });
    }

    const problemRef = explicitProblemId
      ? this.problemsCol().doc(explicitProblemId)
      : this.problemsCol().doc();
    const now = this.firestore.serverTimestamp();

    const versionRef = versionInput
      ? this.versionsCol(problemRef.id).doc()
      : null;

    await this.firestore.runTransaction(async (tx) => {
      if (explicitProblemId) {
        const existing = await tx.get(problemRef);
        if (existing.exists && !existing.data()?.['deletedAt']) {
          throw new ConflictException({
            code: 'PROBLEM_ID_CONFLICT',
            message: `Problem "${explicitProblemId}" already exists`,
          });
        }
      }

      const problemPayload = this.stripUndefined({
        ...problemInput,
        id: problemRef.id,
        slug: problemInput.slug.trim().toLowerCase(),
        draftVersionId:
          versionRef && problemInput.status !== ProblemStatus.PUBLISHED
            ? versionRef.id
            : problemInput.draftVersionId,
        currentVersionId:
          versionRef && problemInput.status === ProblemStatus.PUBLISHED
            ? versionRef.id
            : problemInput.currentVersionId,
        supportedLanguages:
          versionInput?.supportedLanguages ??
          problemInput.supportedLanguages ??
          [],
        submissionsCount: problemInput.submissionsCount ?? 0,
        createdAt: now,
        updatedAt: now,
      });

      tx.set(problemRef, problemPayload);

      if (versionRef && versionInput) {
        const versionPayload = this.stripUndefined({
          ...versionInput,
          id: versionRef.id,
          problemId: problemRef.id,
          versionNumber: 1,
          status: versionInput.status ?? problemInput.status,
          createdAt: now,
          updatedAt: now,
        });
        tx.set(versionRef, versionPayload);
      }
    });

    const createdProblemSnap = await problemRef.get();
    const problem = this.mapProblem(createdProblemSnap);

    let version: ProblemVersion | undefined;
    if (versionRef) {
      const createdVersionSnap = await versionRef.get();
      version = this.mapVersion(problem.id, createdVersionSnap);
    }

    return { problem, version };
  }

  async updateProblem(
    problemId: string,
    patch: Partial<Omit<Problem, 'id' | 'createdAt' | 'updatedAt'>>,
  ): Promise<Problem> {
    const problemRef = this.problemsCol().doc(problemId);

    if (patch.slug) {
      const normalizedSlug = patch.slug.trim().toLowerCase();
      const conflict = await this.findBySlug(normalizedSlug);
      if (conflict && conflict.id !== problemId) {
        throw new ConflictException({
          code: 'PROBLEM_SLUG_CONFLICT',
          message: `A problem with slug "${normalizedSlug}" already exists`,
        });
      }
      patch = { ...patch, slug: normalizedSlug };
    }

    const sanitized = this.stripUndefined(patch);

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(problemRef);
      if (!snap.exists || snap.data()?.['deletedAt']) {
        throw new EntityNotFoundError(this.collectionName, problemId);
      }
      tx.update(problemRef, {
        ...sanitized,
        updatedAt: this.firestore.serverTimestamp(),
      });
    });

    const updatedSnap = await problemRef.get();
    return this.mapProblem(updatedSnap);
  }

  async getVersion(
    problemId: string,
    versionId: string,
  ): Promise<ProblemVersion | null> {
    const trimmed = versionId.trim();
    if (!trimmed || trimmed.includes('/')) {
      return null;
    }
    const snap = await this.versionsCol(problemId).doc(trimmed).get();
    if (!snap.exists) {
      return null;
    }
    return this.mapVersion(problemId, snap);
  }

  async listVersions(problemId: string): Promise<ProblemVersion[]> {
    const snap = await this.versionsCol(problemId)
      .orderBy('versionNumber', 'desc')
      .get();
    return snap.docs.map((doc) => this.mapVersion(problemId, doc));
  }

  async createNewVersion(
    problemId: string,
    versionInput: Omit<
      ProblemVersion,
      'id' | 'problemId' | 'versionNumber' | 'createdAt' | 'updatedAt'
    >,
  ): Promise<ProblemVersion> {
    const versions = await this.listVersions(problemId);
    const maxVersion = versions.reduce(
      (max, v) => Math.max(max, v.versionNumber),
      0,
    );
    const versionRef = this.versionsCol(problemId).doc();
    const now = this.firestore.serverTimestamp();

    const payload = this.stripUndefined({
      ...versionInput,
      id: versionRef.id,
      problemId,
      versionNumber: maxVersion + 1,
      status: versionInput.status ?? ProblemStatus.DRAFT,
      createdAt: now,
      updatedAt: now,
    });

    await versionRef.set(payload);
    const snap = await versionRef.get();
    return this.mapVersion(problemId, snap);
  }

  async updateMutableVersion(
    problemId: string,
    versionId: string,
    patch: Partial<
      Omit<
        ProblemVersion,
        'id' | 'problemId' | 'versionNumber' | 'createdAt' | 'updatedAt'
      >
    >,
  ): Promise<ProblemVersion> {
    const versionRef = this.versionsCol(problemId).doc(versionId);
    const sanitized = this.stripUndefined(patch);

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(versionRef);
      if (!snap.exists) {
        throw new EntityNotFoundError(`problems/${problemId}/versions`, versionId);
      }
      const existing = snap.data() as Record<string, unknown>;
      if (existing['status'] === ProblemStatus.PUBLISHED) {
        throw new ConflictException({
          code: 'PROBLEM_VERSION_IMMUTABLE',
          message:
            'Published problem versions are immutable; create a new draft version instead',
        });
      }
      tx.update(versionRef, {
        ...sanitized,
        updatedAt: this.firestore.serverTimestamp(),
      });
    });

    const updatedSnap = await versionRef.get();
    return this.mapVersion(problemId, updatedSnap);
  }

  async getTestSuite(
    problemId: string,
    suiteIdOrVersionId?: string,
  ): Promise<TestSuite | null> {
    if (suiteIdOrVersionId) {
      const direct = await this.testSuitesCol(problemId)
        .doc(suiteIdOrVersionId)
        .get();
      if (direct.exists) {
        return this.mapTestSuite(problemId, direct);
      }

      const byVersion = await this.testSuitesCol(problemId)
        .where('problemVersionId', '==', suiteIdOrVersionId)
        .limit(1)
        .get();
      if (byVersion.docs[0]?.exists) {
        return this.mapTestSuite(problemId, byVersion.docs[0]);
      }
    }

    const anySuite = await this.testSuitesCol(problemId).limit(1).get();
    if (anySuite.docs[0]?.exists) {
      return this.mapTestSuite(problemId, anySuite.docs[0]);
    }
    return null;
  }

  async upsertTestSuite(
    problemId: string,
    input: {
      tenantId: string;
      problemVersionId: string;
      testCases: TestSuite['testCases'];
      privateEditorialMarkdown?: string;
      createdBy: string;
      suiteId?: string;
    },
  ): Promise<TestSuite> {
    const suiteId = input.suiteId ?? input.problemVersionId;
    const suiteRef = this.testSuitesCol(problemId).doc(suiteId);
    const totalWeight = input.testCases.reduce((sum, tc) => sum + tc.weight, 0);

    await this.firestore.runTransaction(async (tx) => {
      const existing = await tx.get(suiteRef);
      const existingData = existing.data();
      const now = this.firestore.serverTimestamp();
      const payload = this.stripUndefined({
        id: suiteRef.id,
        serverOnly: true,
        tenantId: input.tenantId,
        problemId,
        problemVersionId: input.problemVersionId,
        testCases: input.testCases,
        privateEditorialMarkdown: input.privateEditorialMarkdown,
        totalWeight,
        createdBy: existing.exists
          ? (existingData?.['createdBy'] ?? input.createdBy)
          : input.createdBy,
        createdAt: existing.exists ? existingData?.['createdAt'] : now,
        updatedAt: now,
      });

      tx.set(suiteRef, payload);
    });

    const snap = await suiteRef.get();
    return this.mapTestSuite(problemId, snap);
  }

  async getUserCompletionMap(
    userId: string,
    tenantId?: string,
  ): Promise<Map<string, 'SOLVED' | 'ATTEMPTED'>> {
    let query: admin.firestore.Query = this.firestore
      .collection('submissions')
      .where('userId', '==', userId);
    if (tenantId) {
      query = query.where('tenantId', '==', tenantId);
    }

    const snap = await query.limit(500).get();
    const map = new Map<string, 'SOLVED' | 'ATTEMPTED'>();
    for (const doc of snap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const problemId = data['problemId'];
      if (typeof problemId !== 'string') {
        continue;
      }
      const verdict = data['verdict'];
      if (verdict === 'ACCEPTED') {
        map.set(problemId, 'SOLVED');
      } else if (!map.has(problemId)) {
        map.set(problemId, 'ATTEMPTED');
      }
    }
    return map;
  }

  async getUserTenantRole(
    userId: string,
    tenantId: string,
  ): Promise<string | null> {
    const trimmed = tenantId.trim();
    if (!trimmed || trimmed.includes('/')) {
      return null;
    }
    const memberSnap = await this.firestore
      .collection('tenants')
      .doc(trimmed)
      .collection('memberships')
      .doc(userId)
      .get();
    if (!memberSnap.exists) {
      return null;
    }
    const data = memberSnap.data();
    if (data?.['status'] !== 'ACTIVE' || typeof data['role'] !== 'string') {
      return null;
    }
    return data['role'];
  }

  async getUserActiveTenantIds(userId: string): Promise<string[]> {
    const tenantsSnap = await this.firestore.collection('tenants').get();
    const activeIds: string[] = [];
    await Promise.all(
      tenantsSnap.docs.map(async (tenantDoc) => {
        const memberSnap = await tenantDoc.ref
          .collection('memberships')
          .doc(userId)
          .get();
        if (memberSnap.exists && memberSnap.data()?.['status'] === 'ACTIVE') {
          activeIds.push(tenantDoc.id);
        }
      }),
    );
    return activeIds;
  }
}
