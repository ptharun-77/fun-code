import {
  AiMessageRole,
  AssessmentType,
  DifficultyLevel,
  Role,
  SubmissionStatus,
  Verdict,
} from '@fun-code/contracts';
import { describe, expect, it } from 'vitest';
import {
  createAiMessageSchema,
  createAssessmentSchema,
  createAuditLogSchema,
  createCertificateSchema,
  createContestSchema,
  createProblemSchema,
  createSubmissionSchema,
  createTenantSchema,
  createTestSuiteSchema,
  createUserSchema,
  cursorPaginationQuerySchema,
  languageRuntimeConfigSchema,
  paginationQuerySchema,
  standardEventEnvelopeSchema,
  updateProblemSchema,
} from './index.js';

describe('validation schemas', () => {
  it('validates valid DTO inputs across core entities', () => {
    const user = createUserSchema.parse({
      email: 'student@college.edu',
      displayName: 'Aarav Sharma',
      globalRole: Role.STUDENT,
    });
    expect(user.email).toBe('student@college.edu');

    const tenant = createTenantSchema.parse({
      name: 'MIT Engineering',
      slug: 'mit-engineering',
    });
    expect(tenant.plan).toBe('spark-free');

    const problem = createProblemSchema.parse({
      slug: 'two-sum',
      title: 'Two Sum',
      difficulty: DifficultyLevel.EASY,
      tags: ['arrays', 'hashmap'],
    });
    expect(problem.isPublic).toBe(false);

    const submission = createSubmissionSchema.parse({
      problemId: 'prob-1',
      problemVersionId: 'pv-1',
      languageId: 'python-3.12',
      sourceCode: 'print("hello")',
    });
    expect(submission.languageId).toBe('python-3.12');

    const assessment = createAssessmentSchema.parse({
      title: 'Midterm DSA',
      type: AssessmentType.EXAM,
      problemIds: ['prob-1'],
      durationMinutes: 60,
      startsAt: '2026-12-20T10:00:00.000Z',
      endsAt: '2026-12-20T11:00:00.000Z',
    });
    expect(assessment.proctored).toBe(false);

    const contest = createContestSchema.parse({
      title: 'Winter Code Cup',
      slug: 'winter-code-cup',
      problemIds: ['prob-1'],
      startsAt: '2026-12-21T10:00:00.000Z',
      endsAt: '2026-12-21T13:00:00.000Z',
    });
    expect(contest.isRated).toBe(false);

    const aiMessage = createAiMessageSchema.parse({
      sessionId: 'sess-1',
      role: AiMessageRole.USER,
      content: 'Explain time complexity of binary search.',
    });
    expect(aiMessage.role).toBe(AiMessageRole.USER);

    const cert = createCertificateSchema.parse({
      userId: 'user-1',
      recipientName: 'Aarav Sharma',
      title: 'DSA Foundations',
      verificationCode: 'FC-2026-XYZ123',
      issuedAt: '2026-12-16T00:00:00.000Z',
    });
    expect(cert.isPublic).toBe(true);

    const runtime = languageRuntimeConfigSchema.parse({
      languageId: 'python-3.12',
      displayName: 'Python 3.12',
      version: '3.12',
      dockerImage: 'python:3.12-alpine',
      compileCmd: null,
      runCmd: 'python3 main.py',
      cpuLimit: 1,
      memoryMb: 256,
      timeoutMs: 2000,
      enabled: true,
      starterTemplate: 'print("hello")',
    });
    expect(runtime.compileCmd).toBeNull();

    const event = standardEventEnvelopeSchema.parse({
      eventId: 'evt-1',
      eventType: 'submission.completed',
      tenantId: 'tenant-1',
      actorId: 'user-1',
      resourceId: 'sub-1',
      occurredAt: '2026-12-16T00:00:00.000Z',
      schemaVersion: 1,
      correlationId: 'corr-1',
      idempotencyKey: 'idem-1',
      payload: {
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.ACCEPTED,
      },
    });
    expect(event.schemaVersion).toBe(1);
  });

  it('applies pagination defaults cleanly', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(cursorPaginationQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it('rejects invalid inputs', () => {
    expect(() =>
      createUserSchema.parse({
        email: 'not-an-email',
        displayName: 'A',
      }),
    ).toThrow();

    expect(() =>
      createTenantSchema.parse({
        name: 'Bad Slug',
        slug: 'INVALID SLUG!',
      }),
    ).toThrow();

    expect(() =>
      createTestSuiteSchema.parse({
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        testCases: [],
      }),
    ).toThrow();

    expect(() =>
      createSubmissionSchema.parse({
        problemId: '',
        problemVersionId: 'pv-1',
        languageId: 'python-3.12',
        sourceCode: '',
      }),
    ).toThrow();
  });

  it('rejects unknown fields via .strict()', () => {
    expect(() =>
      createSubmissionSchema.parse({
        problemId: 'prob-1',
        problemVersionId: 'pv-1',
        languageId: 'python-3.12',
        sourceCode: 'print(1)',
        tenantId: 'spoofed-tenant',
      }),
    ).toThrow();

    expect(() =>
      updateProblemSchema.parse({
        title: 'Updated Title',
        unexpectedField: true,
      }),
    ).toThrow();

    expect(() =>
      createAuditLogSchema.parse({
        actorId: 'user-1',
        actorRole: Role.COLLEGE_ADMIN,
        action: 'PROBLEM_PUBLISHED',
        targetType: 'problem',
        targetId: 'prob-1',
        occurredAt: '2026-12-16T00:00:00.000Z',
        extraFlag: 'nope',
      }),
    ).toThrow();
  });
});
