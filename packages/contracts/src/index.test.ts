import { describe, expect, it } from 'vitest';
import {
  AccountStatus,
  BackgroundJobType,
  QueueName,
  Role,
  SubmissionStatus,
  TenantStatus,
  UserRole,
  Verdict,
} from './index.js';
import type {
  AnalyticsAggregateJobPayload,
  ApiErrorEnvelope,
  BackgroundQueueJobPayloadMap,
  CertificatePdfJobPayload,
  CursorPaginationResult,
  EmailNotificationJobPayload,
  LanguageRuntimeConfig,
  RosterImportJobPayload,
  StandardEventEnvelope,
  TestSuite,
  UsageMeteringJobPayload,
} from './index.js';

describe('contracts enums and types', () => {
  it('exports all SRS v2.0 role, status, and verdict enums', () => {
    expect(Object.values(Role)).toEqual([
      'SUPER_ADMIN',
      'PLATFORM_ADMIN',
      'COLLEGE_ADMIN',
      'COLLEGE_COORDINATOR',
      'MENTOR',
      'CONTENT_REVIEWER',
      'CONTEST_MANAGER',
      'STUDENT',
    ]);
    expect(UserRole.STUDENT).toBe('STUDENT');
    expect(AccountStatus.INVITED).toBe('INVITED');
    expect(TenantStatus.ARCHIVED).toBe('ARCHIVED');
    expect(SubmissionStatus.DISPATCHED).toBe('DISPATCHED');
    expect(Verdict.TLE).toBe('TLE');
    expect(QueueName.JUDGE_SUBMISSIONS).toBe('judge-submissions');
    expect(QueueName.JUDGE_RUN).toBe('judge-run');
    expect(QueueName.JUDGE_SUBMIT).toBe('judge-submit');
    expect(QueueName.GROWTH_EVENTS).toBe('growthEvents');
    expect(QueueName.BACKGROUND_JOBS).toBe('background-jobs');
    expect(QueueName.CERTIFICATES_PDF).toBe('certificates-pdf');
    expect(QueueName.ROSTER_IMPORTS).toBe('roster-imports');
    expect(QueueName.ANALYTICS_AGGREGATES).toBe('analytics-aggregates');
    expect(QueueName.USAGE_METERING).toBe('usage-metering');
    expect(QueueName.EMAIL_NOTIFICATIONS).toBe('email-notifications');
    expect(BackgroundJobType.METER_USAGE).toBe('METER_USAGE');
  });

  it('supports typed background queue job payloads for all five T6 queues', () => {
    const certJob: CertificatePdfJobPayload = {
      certificateId: 'cert-1',
      tenantId: 'tenant-1',
      userId: 'user-1',
      recipientName: 'Aarav Sharma',
      title: 'DSA Foundations',
      verificationCode: 'FC-2026-XYZ',
      issuedAt: '2026-12-18T00:00:00.000Z',
      correlationId: 'corr-1',
      idempotencyKey: 'idem-cert-1',
    };
    const rosterJob: RosterImportJobPayload = {
      importId: 'imp-1',
      tenantId: 'tenant-1',
      actorId: 'admin-1',
      csvContent: 'email,displayName,role\nstudent@college.edu,Student,STUDENT',
      defaultRole: Role.STUDENT,
      sendInvitationEmails: true,
      correlationId: 'corr-2',
      idempotencyKey: 'idem-imp-1',
    };
    const analyticsJob: AnalyticsAggregateJobPayload = {
      tenantId: 'tenant-1',
      periodKey: '2026-12',
      granularity: 'monthly',
      correlationId: 'corr-3',
      idempotencyKey: 'idem-analytics-1',
    };
    const usageJob: UsageMeteringJobPayload = {
      operation: 'threshold-alert',
      tenantId: 'tenant-1',
      periodKey: '2026-12',
      resourceType: 'aiRequests',
      thresholdPercent: 85,
      currentValue: 850,
      limitValue: 1000,
      correlationId: 'corr-4',
      idempotencyKey: 'idem-usage-1',
    };
    const emailJob: EmailNotificationJobPayload = {
      tenantId: 'tenant-1',
      to: ['admin@college.edu'],
      subject: 'Usage alert',
      text: 'Reached 85% of monthly AI requests.',
      correlationId: 'corr-5',
      idempotencyKey: 'idem-email-1',
    };

    const payloadMap: BackgroundQueueJobPayloadMap = {
      [QueueName.CERTIFICATES_PDF]: certJob,
      [QueueName.ROSTER_IMPORTS]: rosterJob,
      [QueueName.ANALYTICS_AGGREGATES]: analyticsJob,
      [QueueName.USAGE_METERING]: usageJob,
      [QueueName.EMAIL_NOTIFICATIONS]: emailJob,
    };

    expect(payloadMap[QueueName.CERTIFICATES_PDF].certificateId).toBe('cert-1');
    expect(payloadMap[QueueName.ROSTER_IMPORTS].importId).toBe('imp-1');
    expect(payloadMap[QueueName.ANALYTICS_AGGREGATES].granularity).toBe('monthly');
    expect(payloadMap[QueueName.USAGE_METERING].operation).toBe('threshold-alert');
    expect(payloadMap[QueueName.EMAIL_NOTIFICATIONS].to).toHaveLength(1);
  });

  it('supports standard envelopes, cursor pagination, runtime registry, and server-only TestSuite', () => {
    const errorEnvelope: ApiErrorEnvelope = {
      code: 'TENANT_ISOLATION_VIOLATION',
      message: 'Cross-tenant access denied',
      requestId: 'req-123',
    };
    const paged: CursorPaginationResult<string> = {
      items: ['a', 'b'],
      nextCursor: 'cursor-2',
      hasMore: true,
    };
    const event: StandardEventEnvelope<{ status: SubmissionStatus }> = {
      eventId: 'evt-1',
      eventType: 'submission.queued',
      tenantId: 'tenant-1',
      actorId: 'user-1',
      resourceId: 'sub-1',
      occurredAt: '2026-12-16T00:00:00.000Z',
      schemaVersion: 1,
      correlationId: 'corr-1',
      idempotencyKey: 'idem-1',
      payload: { status: SubmissionStatus.QUEUED },
    };
    const runtime: LanguageRuntimeConfig = {
      languageId: 'python-3.12',
      displayName: 'Python 3.12',
      version: '3.12.0',
      dockerImage: 'python:3.12-alpine',
      compileCmd: null,
      runCmd: 'python3 main.py',
      cpuLimit: 1,
      memoryMb: 256,
      timeoutMs: 2000,
      enabled: true,
      starterTemplate: 'print("hello")',
    };
    const suite: TestSuite = {
      id: 'ts-1',
      tenantId: 'tenant-1',
      problemId: 'prob-1',
      problemVersionId: 'pv-1',
      serverOnly: true,
      testCases: [{ id: 'tc-1', input: '1 2', expectedOutput: '3', isHidden: true, weight: 100 }],
      totalWeight: 100,
      createdBy: 'user-1',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    };

    expect(errorEnvelope.code).toBe('TENANT_ISOLATION_VIOLATION');
    expect(paged.hasMore).toBe(true);
    expect(event.schemaVersion).toBe(1);
    expect(runtime.enabled).toBe(true);
    expect(suite.serverOnly).toBe(true);
  });
});
