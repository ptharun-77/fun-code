import {
  CheckerType,
  DifficultyLevel,
  ProblemStatus,
  ProblemVisibility,
  ProgrammingLanguage,
} from '@fun-code/contracts';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import { ContentService } from './content.service';

function makeProblemFirestore(
  problems: Record<string, Record<string, unknown>>,
  versions: Record<string, Record<string, unknown>>,
): FirestoreService {
  return {
    normalizeTimestamp: (v: unknown) =>
      typeof v === 'string' ? v : '2026-12-29T00:00:00.000Z',
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: () => {
          const map = name === 'problems' ? problems : versions;
          const data = map[id];
          return Promise.resolve({
            exists: Boolean(data),
            id,
            data: () => data,
          });
        },
        collection: () => ({
          doc: (vid: string) => ({
            get: () => {
              const data = versions[vid];
              return Promise.resolve({
                exists: Boolean(data),
                id: vid,
                data: () => data,
              });
            },
          }),
        }),
      }),
      where: (field: string, _op: string, value: unknown) => {
        const filters: Array<{ field: string; value: unknown }> = [
          { field, value },
        ];
        const builder = {
          where: (f2: string, _op2: string, v2: unknown) => {
            filters.push({ field: f2, value: v2 });
            return builder;
          },
          limit: () => ({
            get: () => {
              const source = name === 'problems' ? problems : versions;
              const docs = Object.entries(source)
                .filter(([, d]) => filters.every((f) => d[f.field] === f.value))
                .map(([id, d]) => ({
                  id,
                  exists: true,
                  data: () => d,
                }));
              return Promise.resolve({ empty: docs.length === 0, docs });
            },
          }),
        };
        return builder;
      },
    }),
  } as unknown as FirestoreService;
}

describe('ContentService (Problems API)', () => {
  const problems = {
    'prob-public': {
      tenantId: 'platform',
      slug: 'two-sum',
      title: 'Two Sum',
      problemNumber: 1,
      difficulty: DifficultyLevel.EASY,
      visibility: ProblemVisibility.PUBLIC,
      status: ProblemStatus.PUBLISHED,
      isPublic: true,
      tags: ['array'],
      supportedLanguages: [ProgrammingLanguage.PYTHON],
      activeVersionId: 'prob-public_v1',
    },
    'prob-other-tenant': {
      tenantId: 'other-college',
      slug: 'secret-prob',
      title: 'Secret Problem',
      problemNumber: 2,
      difficulty: DifficultyLevel.HARD,
      visibility: ProblemVisibility.TENANT,
      status: ProblemStatus.PUBLISHED,
      isPublic: false,
      tags: [],
      supportedLanguages: [ProgrammingLanguage.PYTHON],
      activeVersionId: 'prob-other-tenant_v1',
    },
  };

  const versions = {
    'prob-public_v1': {
      problemId: 'prob-public',
      tenantId: 'platform',
      versionNumber: 1,
      statementMarkdown: '# Two Sum',
      constraintsMarkdown: 'n <= 10^4',
      sampleTestCases: [{ input: '1 2', expectedOutput: '3', isHidden: false }],
      hiddenTestCases: [{ input: '99 1', expectedOutput: '100', isHidden: true }],
      editorial: 'Secret editorial solution',
      starterCodeByLanguage: { python: 'def solve(): pass' },
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      checkerType: CheckerType.EXACT,
    },
  };

  it('lists published public and tenant problems and strips hidden tests and editorial from bundle', async () => {
    const service = new ContentService(makeProblemFirestore(problems, versions));

    const listed = await service.listProblems('dev-campus');
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.slug).toBe('two-sum');

    const bundle = await service.getProblemBundle('dev-campus', 'two-sum');
    expect(bundle.problem.id).toBe('prob-public');
    expect(bundle.version.hiddenTestCases).toEqual([]);
    expect('editorial' in bundle.version).toBe(false);
  });

  it('enforces tenant isolation (403) and returns 404 for missing problems', async () => {
    const service = new ContentService(makeProblemFirestore(problems, versions));

    await expect(
      service.getProblemBundle('dev-campus', 'prob-other-tenant'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.getProblemBundle('dev-campus', 'does-not-exist'),
    ).rejects.toThrow(NotFoundException);
  });
});
