import { describe, expect, it } from 'vitest';
import {
  AccountStatus,
  BackgroundJobType,
  DifficultyLevel,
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
  CollegePerformanceIndex,
  CollegePerformanceIndexWeights,
  CursorPaginationResult,
  EmailNotificationJobPayload,
  GrowthEventJobPayload,
  GrowthScoreBreakdown,
  GrowthScoreComponentScores,
  GrowthScoreConfig,
  HeatmapCell,
  LanguageRuntimeConfig,
  MentorOverviewResponse,
  MentorStudentOverviewItem,
  PlatformAnalyticsOverviewSnapshot,
  PlatformTopCollegeEntry,
  RosterImportJobPayload,
  SkillConfidenceLabel,
  SkillGapEntry,
  SkillNode,
  SkillRecommendation,
  StandardEventEnvelope,
  Student360Snapshot,
  StudentHealthState,
  TenantAnalyticsOverviewSnapshot,
  TestSuite,
  UsageMeteringJobPayload,
  UserSkillSnapshot,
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

  it('exports all Stage 3 intelligence & analytics contracts cleanly', () => {
    const confidence: SkillConfidenceLabel = 'HIGH';
    const health: StudentHealthState = 'HEALTHY';
    const weights: CollegePerformanceIndexWeights = {
      avgSkill: 0.3,
      growth: 0.2,
      courseCompletion: 0.15,
      contest: 0.1,
      assessment: 0.1,
      participation: 0.1,
      consistency: 0.05,
    };
    const components: GrowthScoreComponentScores = {
      problemSolving: 80,
      skillMastery: 75,
      difficultyProgression: 60,
      consistency: 70,
      contest: 50,
      assessment: 85,
      codeQuality: 90,
    };
    const config: GrowthScoreConfig = {
      version: '1.0.0',
      weights: {
        problemSolving: 0.25,
        skillMastery: 0.2,
        difficultyProgression: 0.15,
        consistency: 0.15,
        contest: 0.1,
        assessment: 0.1,
        codeQuality: 0.05,
      },
      easyOnlyMasteryCap: 55,
      mediumUnlockedMasteryCap: 80,
      confidenceThresholds: { mediumMin: 3, highMin: 8 },
    };
    const breakdown: GrowthScoreBreakdown = {
      version: config.version,
      overallScore: 73.5,
      confidence,
      evidenceCount: 10,
      components,
      weights: config.weights,
    };
    const growthPayload: GrowthEventJobPayload = {
      submissionId: 'sub-1',
      tenantId: 't1',
      userId: 'u1',
      problemId: 'p1',
      problemVersionId: 'v1',
      verdict: Verdict.ACCEPTED,
      score: 100,
      passedCount: 2,
      totalCount: 2,
      completedAt: '2026-12-21T00:00:00.000Z',
      idempotencyKey: 'idem-g-1',
      eventType: 'submission.completed',
    };
    const cpi: CollegePerformanceIndex = {
      version: '1.0.0',
      normalizedScore: 78,
      eligible: true,
      minimumSampleSize: 5,
      actualSampleSize: 12,
      components: {
        avgSkill: 70,
        growth: 75,
        courseCompletion: 80,
        contest: 65,
        assessment: 82,
        participation: 90,
        consistency: 72,
      },
      weights,
    };
    const cell: HeatmapCell = { avgMastery: 72, learnerCount: 5, masterySum: 360 };
    const gap: SkillGapEntry = {
      skillId: 'dynamic-programming',
      avgMastery: 30,
      gapScore: 70,
      learnerCount: 5,
      lowMasteryCount: 4,
    };
    const topCollege: PlatformTopCollegeEntry = {
      tenantId: 't1',
      tenantName: 'MIT',
      cpiScore: 78,
      activeStudents: 12,
      totalStudents: 15,
      avgGrowthScore: 75,
      passRate: 88,
    };
    const node: SkillNode = {
      id: 'arrays-hashing',
      slug: 'arrays-hashing',
      name: 'Arrays & Hashing',
      category: 'DSA',
      parentId: 'dsa',
      prerequisiteIds: ['languages'],
      description: 'Array problems',
      difficultyBaseline: DifficultyLevel.EASY,
      order: 21,
    };
    const skillSnap: UserSkillSnapshot = {
      id: 'arrays-hashing',
      userId: 'u1',
      tenantId: 't1',
      skillId: 'arrays-hashing',
      masteryScore: 52,
      confidence,
      evidenceCount: 9,
      solvedCount: 9,
      attemptCount: 9,
      distinctEasySolved: 9,
      distinctMediumSolved: 0,
      distinctHardSolved: 0,
      solvedProblemIds: ['p1'],
      attemptedProblemIds: ['p1'],
      recentVerdicts: { [Verdict.ACCEPTED]: 9 },
      recentFailureCount: 0,
      consecutiveSuccessCount: 9,
      averageCodeQuality: 95,
      updatedAt: '2026-12-21T00:00:00.000Z',
    };
    const rec: SkillRecommendation = {
      id: 'rec-1',
      skillId: 'arrays-hashing',
      skillName: 'Arrays & Hashing',
      ruleType: 'DIFFICULTY_STEP_UP',
      priority: 80,
      title: 'Step up',
      reason: 'Consistent success',
      suggestedDifficulty: DifficultyLevel.MEDIUM,
      recommendedSkillId: 'arrays-hashing',
      actionLabel: 'Attempt MEDIUM',
      status: 'ACTIVE',
    };
    const stu360: Student360Snapshot = {
      id: 'u1',
      tenantId: 't1',
      userId: 'u1',
      growthScore: 73.5,
      growthBreakdown: breakdown,
      confidence,
      evidenceCount: 10,
      healthState: health,
      healthReasons: ['Steady streak'],
      skillMasteryMap: { 'arrays-hashing': 52 },
      solvedByDifficulty: { EASY: 9, MEDIUM: 0, HARD: 0 },
      totalSubmissions: 10,
      acceptedSubmissions: 9,
      streakDays: 5,
      contestScore: 50,
      assessmentScore: 85,
      courseCompletionRate: 70,
      recentVerdicts: { [Verdict.ACCEPTED]: 9 },
      updatedAt: '2026-12-21T00:00:00.000Z',
    };
    const mentorItem: MentorStudentOverviewItem = {
      studentId: 'u1',
      growthScore: 73.5,
      confidence,
      evidenceCount: 10,
      healthState: health,
      reasons: ['Steady streak'],
    };
    const mentorResp: MentorOverviewResponse = {
      tenantId: 't1',
      mentorUid: 'm1',
      totalAssignedStudents: 1,
      summaryCounts: { HEALTHY: 1, ATTENTION: 0, CRITICAL: 0 },
      students: [mentorItem],
    };
    const tenantOverview: TenantAnalyticsOverviewSnapshot = {
      id: 'overview',
      tenantId: 't1',
      totalStudents: 15,
      activeStudents: 12,
      totalSubmissionsProcessed: 100,
      acceptedSubmissionsProcessed: 88,
      departmentHeatmaps: { cse: { 'arrays-hashing': cell } },
      batchHeatmaps: { b1: { 'arrays-hashing': cell } },
      skillSummaryMap: { 'arrays-hashing': { ...cell, lowMasteryCount: 1 } },
      skillGapHeatmap: [gap],
      weakSkills: [gap],
      assignmentCompletion: {
        completedCount: 10,
        totalAssignedCount: 12,
        completionRate: 83.33,
      },
      collegePerformanceIndex: cpi,
      updatedAt: '2026-12-21T00:00:00.000Z',
    };
    const platformOverview: PlatformAnalyticsOverviewSnapshot = {
      id: 'overview',
      globalKpis: {
        totalTenants: 1,
        activeTenants: 1,
        totalStudents: 15,
        activeStudents: 12,
        totalSubmissionsProcessed: 100,
        avgGrowthScore: 75,
        avgPassRate: 88,
      },
      topColleges: [topCollege],
      tenantSummaries: { t1: topCollege },
      systemHealth: {
        status: 'HEALTHY',
        analyticsPipelineStatus: 'ACTIVE',
        totalEventsProcessed: 100,
      },
      updatedAt: '2026-12-21T00:00:00.000Z',
    };

    expect(growthPayload.eventType).toBe('submission.completed');
    expect(node.id).toBe('arrays-hashing');
    expect(skillSnap.masteryScore).toBe(52);
    expect(rec.status).toBe('ACTIVE');
    expect(stu360.healthState).toBe('HEALTHY');
    expect(mentorResp.totalAssignedStudents).toBe(1);
    expect(tenantOverview.collegePerformanceIndex.normalizedScore).toBe(78);
    expect(platformOverview.topColleges).toHaveLength(1);
  });
});
