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
  analyticsAggregateJobSchema,
  analyticsExportQuerySchema,
  certificatePdfJobSchema,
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
  emailNotificationJobSchema,
  evaluateGrowthScoreSchema,
  growthEventJobSchema,
  languageRuntimeConfigSchema,
  paginationQuerySchema,
  recommendationOverrideSchema,
  rosterImportCsvRowSchema,
  rosterImportJobSchema,
  standardEventEnvelopeSchema,
  updateProblemSchema,
  usageMeteringJobSchema,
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

  it('validates T6 background queue job schemas and rejects invalid or unknown fields', () => {
    const cert = certificatePdfJobSchema.parse({
      certificateId: 'cert-1',
      tenantId: 'tenant-1',
      userId: 'user-1',
      recipientName: 'Aarav Sharma',
      title: 'DSA Foundations',
      verificationCode: 'FC-2026-XYZ',
      issuedAt: '2026-12-18T00:00:00.000Z',
      correlationId: 'corr-1',
      idempotencyKey: 'idem-1',
    });
    expect(cert.certificateId).toBe('cert-1');

    const rosterRow = rosterImportCsvRowSchema.parse({
      email: 'student@college.edu',
      displayName: 'Aarav Sharma',
      role: Role.STUDENT,
      batch: '2026-CSE-A',
    });
    expect(rosterRow.role).toBe(Role.STUDENT);

    const rosterJob = rosterImportJobSchema.parse({
      importId: 'imp-1',
      tenantId: 'tenant-1',
      actorId: 'admin-1',
      csvContent: 'email,displayName,role\na@b.edu,Student,STUDENT',
      correlationId: 'corr-2',
      idempotencyKey: 'idem-2',
    });
    expect(rosterJob.sendInvitationEmails).toBe(true);

    const analytics = analyticsAggregateJobSchema.parse({
      tenantId: 'tenant-1',
      periodKey: '2026-12',
      granularity: 'monthly',
      correlationId: 'corr-3',
      idempotencyKey: 'idem-3',
    });
    expect(analytics.granularity).toBe('monthly');

    const usageAlert = usageMeteringJobSchema.parse({
      operation: 'threshold-alert',
      tenantId: 'tenant-1',
      periodKey: '2026-12',
      resourceType: 'submissions',
      thresholdPercent: 85,
      currentValue: 4250,
      limitValue: 5000,
      correlationId: 'corr-4',
      idempotencyKey: 'idem-4',
    });
    expect(usageAlert.thresholdPercent).toBe(85);

    const usageRollup = usageMeteringJobSchema.parse({
      operation: 'rollup-snapshot',
      tenantId: 'tenant-1',
      periodKey: '2026-12',
      correlationId: 'corr-5',
      idempotencyKey: 'idem-5',
    });
    expect(usageRollup.operation).toBe('rollup-snapshot');

    const email = emailNotificationJobSchema.parse({
      tenantId: 'tenant-1',
      to: ['admin@college.edu'],
      subject: 'Usage alert',
      text: 'Reached 85% threshold.',
      correlationId: 'corr-6',
      idempotencyKey: 'idem-6',
    });
    expect(email.to).toEqual(['admin@college.edu']);

    // Invalid threshold-alert missing required fields
    expect(() =>
      usageMeteringJobSchema.parse({
        operation: 'threshold-alert',
        tenantId: 'tenant-1',
        periodKey: '2026-12',
        correlationId: 'corr-err',
        idempotencyKey: 'idem-err',
      }),
    ).toThrow();

    // Invalid analytics periodKey format & granularity/calendar mismatches
    for (const invalidAnalytics of [
      { periodKey: 'dec-2026', granularity: 'monthly' as const },
      { periodKey: '', granularity: 'daily' as const },
      { periodKey: '2026-12', granularity: 'daily' as const },
      { periodKey: '2026-12-18', granularity: 'monthly' as const },
      { periodKey: '2026-02-30', granularity: 'daily' as const },
      { periodKey: '2026-02-29', granularity: 'daily' as const },
      { periodKey: '2026-13', granularity: 'monthly' as const },
      { periodKey: '2026-00', granularity: 'monthly' as const },
    ]) {
      expect(() =>
        analyticsAggregateJobSchema.parse({
          tenantId: 'tenant-1',
          periodKey: invalidAnalytics.periodKey,
          granularity: invalidAnalytics.granularity,
          correlationId: 'corr-err2',
          idempotencyKey: 'idem-err2',
        }),
      ).toThrow();
    }

    // Valid daily periodKey (including leap-year Feb 29)
    const dailyAnalytics = analyticsAggregateJobSchema.parse({
      tenantId: 'tenant-1',
      periodKey: '2024-02-29',
      granularity: 'daily',
      correlationId: 'corr-daily-ok',
      idempotencyKey: 'idem-daily-ok',
    });
    expect(dailyAnalytics.granularity).toBe('daily');
    expect(dailyAnalytics.periodKey).toBe('2024-02-29');

    // Strict rejection of unknown fields on background job payloads
    expect(() =>
      emailNotificationJobSchema.parse({
        tenantId: 'tenant-1',
        to: ['admin@college.edu'],
        subject: 'Hello',
        text: 'Body',
        correlationId: 'corr-7',
        idempotencyKey: 'idem-7',
        unexpectedExtra: 'rejected',
      }),
    ).toThrow();

    expect(() =>
      certificatePdfJobSchema.parse({
        certificateId: 'cert-1',
        tenantId: 'tenant-1',
        userId: 'user-1',
        recipientName: 'Aarav',
        title: 'Cert',
        verificationCode: 'FC-2026-XYZ',
        issuedAt: '2026-12-18T00:00:00.000Z',
        correlationId: 'corr-8',
        idempotencyKey: 'idem-8',
        injectedAdminFlag: true,
      }),
    ).toThrow();
  });

  it('validates Stage 3 intelligence & analytics schemas and rejects invalid payloads', () => {
    const evalInput = evaluateGrowthScoreSchema.parse({
      components: {
        problemSolving: 80,
        skillMastery: 70,
        difficultyProgression: 60,
        consistency: 50,
        contest: 40,
        assessment: 90,
        codeQuality: 100,
      },
      evidenceCount: 5,
    });
    expect(evalInput.evidenceCount).toBe(5);

    expect(() =>
      evaluateGrowthScoreSchema.parse({
        components: {
          problemSolving: 120,
          skillMastery: 70,
          difficultyProgression: 60,
          consistency: 50,
          contest: 40,
          assessment: 90,
          codeQuality: 100,
        },
      }),
    ).toThrow();

    const override = recommendationOverrideSchema.parse({
      action: 'OVERRIDE',
      reason: 'Focus on prerequisite graphs first',
      targetSkillId: 'trees-graphs',
      customTitle: 'Graph traversal practice',
    });
    expect(override.action).toBe('OVERRIDE');

    expect(() =>
      recommendationOverrideSchema.parse({
        action: 'PIN',
        reason: 'ok',
      }),
    ).toThrow();

    expect(analyticsExportQuerySchema.parse({ format: 'csv' }).format).toBe('csv');
    expect(() => analyticsExportQuerySchema.parse({ format: 'xlsx' })).toThrow();

    const growthJob = growthEventJobSchema.parse({
      submissionId: 'sub-1',
      tenantId: 'mit',
      userId: 'stu-1',
      problemId: 'prob-1',
      problemVersionId: 'v1',
      verdict: Verdict.ACCEPTED,
      score: 100,
      passedCount: 4,
      totalCount: 4,
      completedAt: '2026-12-21T00:00:00.000Z',
      idempotencyKey: 'idem-g-1',
      eventType: 'submission.completed',
    });
    expect(growthJob.eventType).toBe('submission.completed');

    expect(() =>
      growthEventJobSchema.parse({
        submissionId: 'sub-1',
        tenantId: 'mit',
        userId: 'stu-1',
        problemId: 'prob-1',
        problemVersionId: 'v1',
        verdict: Verdict.ACCEPTED,
        score: 150,
        passedCount: 4,
        totalCount: 4,
        completedAt: '2026-12-21T00:00:00.000Z',
        idempotencyKey: 'idem-g-1',
      }),
    ).toThrow();
  });
});
