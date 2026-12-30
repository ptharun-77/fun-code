import {
  type Problem,
  ProblemStatus,
  type ProblemVersion,
  ProblemVisibility,
} from '@fun-code/contracts';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';

export interface PublicProblemBundle {
  problem: Problem;
  version: Omit<ProblemVersion, 'hiddenTestCases' | 'editorial'> & {
    hiddenTestCases: [];
  };
}

function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

@Injectable()
export class ContentService {
  constructor(private readonly firestore: FirestoreService) {}

  async listProblems(
    tenantId: string,
    query: { difficulty?: string; search?: string; limit?: number } = {},
  ): Promise<{ items: Problem[] }> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const [tenantSnap, publicSnap] = await Promise.all([
      tenantId
        ? this.firestore
            .collection('problems')
            .where('tenantId', '==', tenantId)
            .where('status', '==', ProblemStatus.PUBLISHED)
            .limit(limit)
            .get()
        : Promise.resolve(null),
      this.firestore
        .collection('problems')
        .where('isPublic', '==', true)
        .where('status', '==', ProblemStatus.PUBLISHED)
        .where('visibility', '==', ProblemVisibility.PUBLIC)
        .limit(limit)
        .get(),
    ]);

    const byId = new Map<string, Problem>();
    for (const snap of [tenantSnap, publicSnap]) {
      if (!snap) continue;
      for (const doc of snap.docs) {
        if (!byId.has(doc.id)) {
          byId.set(doc.id, this.mapProblem(doc.id, doc.data()));
        }
      }
    }

    let items = Array.from(byId.values());
    if (query.difficulty) {
      const diff = query.difficulty.trim().toUpperCase();
      items = items.filter((p) => (p.difficulty as string) === diff);
    }
    if (query.search) {
      const term = query.search.trim().toLowerCase();
      items = items.filter(
        (p) =>
          p.title.toLowerCase().includes(term) ||
          p.slug.toLowerCase().includes(term) ||
          p.tags.some((t) => t.toLowerCase().includes(term)),
      );
    }

    items.sort((a, b) => (a.problemNumber ?? 9999) - (b.problemNumber ?? 9999));
    return { items: items.slice(0, limit) };
  }

  async getProblemBundle(
    tenantId: string,
    slugOrId: string,
  ): Promise<PublicProblemBundle> {
    const trimmed = slugOrId.trim();
    if (!trimmed) {
      throw new NotFoundException({
        code: 'PROBLEM_NOT_FOUND',
        message: 'Problem identifier is required',
      });
    }

    let problemDoc = await this.firestore.collection('problems').doc(trimmed).get();
    if (!problemDoc.exists) {
      const bySlug = await this.firestore
        .collection('problems')
        .where('slug', '==', trimmed)
        .limit(1)
        .get();
      const firstMatch = bySlug.docs[0];
      if (!firstMatch) {
        throw new NotFoundException({
          code: 'PROBLEM_NOT_FOUND',
          message: `Problem "${trimmed}" not found`,
        });
      }
      problemDoc = firstMatch;
    }

    const problemData = problemDoc.data() ?? {};
    const isTenantProblem = Boolean(tenantId) && problemData['tenantId'] === tenantId;
    const isPublicPublished =
      problemData['isPublic'] === true &&
      problemData['status'] === ProblemStatus.PUBLISHED &&
      problemData['visibility'] === ProblemVisibility.PUBLIC;

    if (!isTenantProblem && !isPublicPublished) {
      throw new ForbiddenException({
        code: 'PROBLEM_ACCESS_DENIED',
        message: 'Problem is not accessible in this tenant',
      });
    }

    const problem = this.mapProblem(problemDoc.id, problemData);
    const version = await this.loadLatestVersion(problemDoc.id, problemData);

    return { problem, version };
  }

  private async loadLatestVersion(
    problemId: string,
    problemData: Record<string, unknown>,
  ): Promise<PublicProblemBundle['version']> {
    const activeVersionId =
      typeof problemData['activeVersionId'] === 'string'
        ? problemData['activeVersionId']
        : undefined;

    const problemRef = this.firestore.collection('problems').doc(problemId);
    let versionData: Record<string, unknown> | null = null;
    let versionId = activeVersionId ?? `${problemId}_v1`;

    if (activeVersionId && typeof (problemRef as { collection?: unknown }).collection === 'function') {
      const subSnap = await problemRef.collection('versions').doc(activeVersionId).get();
      if (subSnap.exists) {
        versionData = subSnap.data() ?? {};
        versionId = subSnap.id;
      }
    }

    if (!versionData && activeVersionId) {
      const topSnap = await this.firestore
        .collection('problemVersions')
        .doc(activeVersionId)
        .get();
      if (topSnap.exists) {
        versionData = topSnap.data() ?? {};
        versionId = topSnap.id;
      }
    }

    if (!versionData) {
      const verQuery = await this.firestore
        .collection('problemVersions')
        .where('problemId', '==', problemId)
        .limit(5)
        .get();
      const sorted = [...verQuery.docs].sort(
        (a, b) =>
          Number(b.data()['versionNumber'] ?? 0) -
          Number(a.data()['versionNumber'] ?? 0),
      );
      const latestDoc = sorted[0];
      if (latestDoc) {
        versionData = latestDoc.data();
        versionId = latestDoc.id;
      }
    }

    if (!versionData) {
      throw new NotFoundException({
        code: 'PROBLEM_VERSION_NOT_FOUND',
        message: `No published version found for problem "${problemId}"`,
      });
    }

    const rawStarter = versionData['starterCodeByLanguage'];
    const starterCodeByLanguage: ProblemVersion['starterCodeByLanguage'] =
      typeof rawStarter === 'object' && rawStarter !== null
        ? (rawStarter as ProblemVersion['starterCodeByLanguage'])
        : {};

    return {
      id: versionId,
      tenantId: readString(
        versionData['tenantId'],
        readString(problemData['tenantId'], 'platform'),
      ),
      problemId,
      versionNumber: Number(versionData['versionNumber'] ?? 1),
      statementMarkdown: readString(versionData['statementMarkdown'], ''),
      inputFormat: readString(versionData['inputFormat'], ''),
      outputFormat: readString(versionData['outputFormat'], ''),
      constraintsMarkdown: readString(versionData['constraintsMarkdown'], ''),
      supportedLanguages: Array.isArray(versionData['supportedLanguages'])
        ? (versionData['supportedLanguages'] as ProblemVersion['supportedLanguages'])
        : Array.isArray(problemData['supportedLanguages'])
          ? (problemData['supportedLanguages'] as ProblemVersion['supportedLanguages'])
          : [],
      sampleTestCases: Array.isArray(versionData['sampleTestCases'])
        ? (versionData['sampleTestCases'] as ProblemVersion['sampleTestCases'])
        : [],
      // Never expose hidden test cases or editorial to client responses
      hiddenTestCases: [],
      starterCodeByLanguage,
      timeLimitMs: Number(versionData['timeLimitMs'] ?? 2000),
      memoryLimitMb: Number(versionData['memoryLimitMb'] ?? 256),
      createdBy: readString(versionData['createdBy'], 'system'),
      createdAt: this.firestore.normalizeTimestamp(versionData['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(versionData['updatedAt']),
    };
  }

  private mapProblem(id: string, data: Record<string, unknown>): Problem {
    return {
      id,
      tenantId: readString(data['tenantId'], 'platform'),
      problemNumber:
        typeof data['problemNumber'] === 'number' ? data['problemNumber'] : undefined,
      slug: readString(data['slug'], id),
      title: readString(data['title'], id),
      difficulty: data['difficulty'] as Problem['difficulty'],
      visibility: data['visibility'] as Problem['visibility'],
      status: data['status'] as Problem['status'],
      isPublic: Boolean(data['isPublic']),
      tags: Array.isArray(data['tags']) ? (data['tags'] as string[]) : [],
      supportedLanguages: Array.isArray(data['supportedLanguages'])
        ? (data['supportedLanguages'] as Problem['supportedLanguages'])
        : [],
      authorId: readString(data['authorId'], 'system'),
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    };
  }
}
