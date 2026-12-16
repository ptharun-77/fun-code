import { describe, expect, it } from 'vitest';
import {
  AccountStatus,
  QueueName,
  Role,
  SubmissionStatus,
  TenantStatus,
  UserRole,
  Verdict,
} from './index.js';
import type {
  ApiErrorEnvelope,
  CursorPaginationResult,
  LanguageRuntimeConfig,
  StandardEventEnvelope,
  TestSuite,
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
