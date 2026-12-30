import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  AccountStatus,
  MentorAssignmentScope,
  RealtimeEventName,
  Role,
  SubmissionStatus,
  TenantStatus,
  Verdict,
} from '@fun-code/contracts';
import {
  ForbiddenException,
  type INestApplication,
  Module,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HttpExceptionFilter } from '../../apps/api/src/common/filters/http-exception.filter';
import { FirestoreService } from '../../apps/api/src/common/firestore/firestore.service';
import type { StoragePort } from '../../apps/api/src/common/ports/storage.port';
import { FirebaseAdminService } from '../../apps/api/src/firebase/firebase-admin.service';
import { AcademicsController } from '../../apps/api/src/modules/academics/academics.controller';
import { AcademicsRepository } from '../../apps/api/src/modules/academics/academics.repository';
import { AcademicsService } from '../../apps/api/src/modules/academics/academics.service';
import {
  AI_PROVIDER_PORT,
  type AiProviderPort,
} from '../../apps/api/src/modules/ai/providers/ai-provider.port';
import { MockAiProviderAdapter } from '../../apps/api/src/modules/ai/providers/mock.adapter';
import { AiPolicyService } from '../../apps/api/src/modules/ai/policy/ai-policy.service';
import { AiSignalsService } from '../../apps/api/src/modules/ai/ai-signals.service';
import { AiController } from '../../apps/api/src/modules/ai/ai.controller';
import { AiService } from '../../apps/api/src/modules/ai/ai.service';
import {
  AnalyticsController,
  Student360Controller,
} from '../../apps/api/src/modules/analytics/analytics.controller';
import { AnalyticsService } from '../../apps/api/src/modules/analytics/analytics.service';
import { FirebaseAuthGuard } from '../../apps/api/src/modules/identity-auth/guards/firebase-auth.guard';
import { TenantRbacGuard } from '../../apps/api/src/modules/identity-auth/guards/tenant-rbac.guard';
import { GrowthScoreService } from '../../apps/api/src/modules/intelligence/growth-score.service';
import { RecommendationService } from '../../apps/api/src/modules/intelligence/recommendation.service';
import { AuditLogService } from '../../apps/api/src/modules/platform-ops/audit-log.service';
import { AuditLogsController } from '../../apps/api/src/modules/platform-ops/audit-logs.controller';
import { UsageMeteringService } from '../../apps/api/src/modules/platform-ops/usage-metering.service';
import { RuntimeRegistryService } from '../../apps/api/src/modules/runtime-registry/runtime-registry.service';
import { SubmissionQueueService } from '../../apps/api/src/modules/submissions/submission-queue.service';
import { SubmissionsController } from '../../apps/api/src/modules/submissions/submissions.controller';
import { SubmissionsRepository } from '../../apps/api/src/modules/submissions/submissions.repository';
import { SubmissionsService } from '../../apps/api/src/modules/submissions/submissions.service';
import { TenantQuotaService } from '../../apps/api/src/modules/tenants/tenant-quota.service';
import { QueueService } from '../../apps/api/src/queue/queue.service';
import { RealtimeGateway } from '../../apps/api/src/realtime/realtime.gateway';
import { InMemorySecurityFirestore } from './_harness/in-memory-firestore';

describe('S5.1 Cross-Tenant Isolation & RBAC Security Suite (SRS §21.1)', () => {
  const store = new InMemorySecurityFirestore();
  let app: INestApplication;
  let httpServer: unknown;
  let academicsService: AcademicsService;
  let realtimeGateway: RealtimeGateway;

  beforeAll(async () => {
    // Seed 2 completely isolated tenants: College A and College B
    store.seed('tenants', 'college-a', {
      id: 'college-a',
      name: 'College A Institute',
      slug: 'college-a',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });
    store.seed('tenants', 'college-b', {
      id: 'college-b',
      name: 'College B University',
      slug: 'college-b',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });

    // Seed users
    store.seed('users', 'stu-a-1', {
      id: 'stu-a-1',
      email: 'stua1@college-a.edu',
      displayName: 'Student A1',
      status: AccountStatus.ACTIVE,
    });
    store.seed('users', 'stu-a-2', {
      id: 'stu-a-2',
      email: 'stua2@college-a.edu',
      displayName: 'Student A2',
      status: AccountStatus.ACTIVE,
    });
    store.seed('users', 'admin-a-1', {
      id: 'admin-a-1',
      email: 'admin@college-a.edu',
      displayName: 'Admin A',
      status: AccountStatus.ACTIVE,
    });
    store.seed('users', 'mentor-a-1', {
      id: 'mentor-a-1',
      email: 'mentor@college-a.edu',
      displayName: 'Mentor A',
      status: AccountStatus.ACTIVE,
    });
    store.seed('users', 'stu-b-1', {
      id: 'stu-b-1',
      email: 'stub1@college-b.edu',
      displayName: 'Student B1',
      status: AccountStatus.ACTIVE,
    });
    store.seed('users', 'admin-b-1', {
      id: 'admin-b-1',
      email: 'admin@college-b.edu',
      displayName: 'Admin B',
      status: AccountStatus.ACTIVE,
    });

    // Seed tenant-scoped memberships cleanly separated per college
    store.seed('tenants/college-a/memberships', 'stu-a-1', {
      id: 'college-a_stu-a-1',
      tenantId: 'college-a',
      userId: 'stu-a-1',
      role: Role.STUDENT,
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/college-a/memberships', 'stu-a-2', {
      id: 'college-a_stu-a-2',
      tenantId: 'college-a',
      userId: 'stu-a-2',
      role: Role.STUDENT,
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/college-a/memberships', 'admin-a-1', {
      id: 'college-a_admin-a-1',
      tenantId: 'college-a',
      userId: 'admin-a-1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/college-a/memberships', 'mentor-a-1', {
      id: 'college-a_mentor-a-1',
      tenantId: 'college-a',
      userId: 'mentor-a-1',
      role: Role.MENTOR,
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/college-b/memberships', 'stu-b-1', {
      id: 'college-b_stu-b-1',
      tenantId: 'college-b',
      userId: 'stu-b-1',
      role: Role.STUDENT,
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/college-b/memberships', 'admin-b-1', {
      id: 'college-b_admin-b-1',
      tenantId: 'college-b',
      userId: 'admin-b-1',
      role: Role.COLLEGE_ADMIN,
      status: AccountStatus.ACTIVE,
    });

    // Seed academic hierarchy & mentor assignment in College A
    store.seed('tenants/college-a/students', 'stu-a-1', {
      id: 'stu-a-1',
      tenantId: 'college-a',
      userId: 'stu-a-1',
      registerNo: 'CA-22-001',
      email: 'stua1@college-a.edu',
      displayName: 'Student A1',
      batchId: 'batch-a-2026',
      sectionId: 'sec-a-1',
      status: AccountStatus.ACTIVE,
    });
    store.seed('tenants/college-a/mentorAssignments', 'assign-m-a', {
      id: 'assign-m-a',
      tenantId: 'college-a',
      mentorUid: 'mentor-a-1',
      scopeType: MentorAssignmentScope.STUDENT,
      targetId: 'stu-a-1',
      active: true,
      createdBy: 'admin-a-1',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    });

    // Seed College B academic record + submissions + AI sessions + analytics snapshots
    store.seed('tenants/college-b/students', 'stu-b-1', {
      id: 'stu-b-1',
      tenantId: 'college-b',
      userId: 'stu-b-1',
      registerNo: 'CB-22-009',
      email: 'stub1@college-b.edu',
      displayName: 'Student B1',
      batchId: 'batch-b-2026',
      status: AccountStatus.ACTIVE,
    });
    store.seed('submissions', 'sub-a-1', {
      id: 'sub-a-1',
      tenantId: 'college-a',
      userId: 'stu-a-1',
      problemId: 'prob-two-sum',
      problemVersionId: 'ver-1',
      languageId: 'python3',
      sourceCode: 'print(1)',
      mode: 'submit',
      status: SubmissionStatus.COMPLETED,
      verdict: Verdict.ACCEPTED,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    });
    store.seed('submissions', 'sub-b-1', {
      id: 'sub-b-1',
      tenantId: 'college-b',
      userId: 'stu-b-1',
      problemId: 'prob-two-sum',
      problemVersionId: 'ver-1',
      languageId: 'python3',
      sourceCode: 'print("college-b secret code")',
      mode: 'submit',
      status: SubmissionStatus.COMPLETED,
      verdict: Verdict.ACCEPTED,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    });
    store.seed('aiSessions', 'ai-sess-a2-1', {
      id: 'ai-sess-a2-1',
      tenantId: 'college-a',
      userId: 'stu-a-2',
      problemId: 'prob-two-sum',
      taskMode: 'PRACTICE',
      policyLevel: 'FULL',
      currentHintLevel: 2,
      totalTokensUsed: 40,
      messageCount: 2,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    });
    store.seed('aiSessions', 'ai-sess-b-1', {
      id: 'ai-sess-b-1',
      tenantId: 'college-b',
      userId: 'stu-b-1',
      problemId: 'prob-two-sum',
      taskMode: 'PRACTICE',
      policyLevel: 'FULL',
      currentHintLevel: 3,
      totalTokensUsed: 60,
      messageCount: 2,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    });
    store.seed('tenants/college-a/analyticsSnapshots', 'overview', {
      id: 'overview',
      tenantId: 'college-a',
      totalStudents: 1,
      activeStudents: 1,
      totalSubmissionsProcessed: 1,
      acceptedSubmissionsProcessed: 1,
      avgGrowthScore: 72,
      departmentHeatmaps: {},
      batchHeatmaps: {},
      skillGapHeatmap: [],
      weakSkills: [],
      assignmentCompletionRate: 100,
      collegePerformanceIndex: {
        version: 'v1',
        rawScore: 72,
        normalizedScore: 72,
        sampleSize: 1,
        meetsMinimumSampleSize: false,
        cohortSizeThreshold: 10,
        computedAt: '2026-12-28T12:00:00.000Z',
      },
      updatedAt: '2026-12-28T12:00:00.000Z',
    });
    store.seed('tenants/college-b/analyticsSnapshots', 'overview', {
      id: 'overview',
      tenantId: 'college-b',
      totalStudents: 25,
      activeStudents: 18,
      totalSubmissionsProcessed: 210,
      acceptedSubmissionsProcessed: 160,
      avgGrowthScore: 81.4,
      departmentHeatmaps: {},
      batchHeatmaps: {},
      skillGapHeatmap: [],
      weakSkills: [],
      assignmentCompletionRate: 88,
      collegePerformanceIndex: {
        version: 'v1',
        rawScore: 82.5,
        normalizedScore: 82.5,
        sampleSize: 25,
        meetsMinimumSampleSize: true,
        cohortSizeThreshold: 10,
        computedAt: '2026-12-28T12:00:00.000Z',
      },
      updatedAt: '2026-12-28T12:00:00.000Z',
    });
    store.seed('studentProfiles', 'stu-a-1', {
      id: 'stu-a-1',
      tenantId: 'college-a',
      userId: 'stu-a-1',
      displayName: 'Student A1',
      overallGrowthScore: 68,
      growthScore: {
        version: 'v1',
        overallScore: 68,
        components: {
          problemSolving: 70,
          skillMastery: 65,
          difficultyProgression: 60,
          consistency: 75,
          contest: 50,
          assessment: 80,
          codeQuality: 70,
        },
        confidence: 'MEDIUM',
        evidenceCount: 12,
        computedAt: '2026-12-28T12:00:00.000Z',
      },
      totalSolved: 5,
      totalSubmissions: 8,
      acceptedSubmissions: 5,
      currentStreakDays: 3,
      longestStreakDays: 4,
      healthState: 'HEALTHY',
      healthReasons: ['Steady practice cadence'],
      recentVerdicts: [Verdict.ACCEPTED],
      weakSkillIds: [],
      strongSkillIds: ['arrays'],
      skillMasteryMap: {},
      recentActivityAt: '2026-12-28T12:00:00.000Z',
      updatedAt: '2026-12-28T12:00:00.000Z',
    });
    store.seed('studentProfiles', 'stu-b-1', {
      id: 'stu-b-1',
      tenantId: 'college-b',
      userId: 'stu-b-1',
      displayName: 'Student B1',
      overallGrowthScore: 84,
      totalSolved: 12,
      totalSubmissions: 15,
      acceptedSubmissions: 12,
      currentStreakDays: 6,
      longestStreakDays: 6,
      healthState: 'HEALTHY',
      healthReasons: ['Confidential College B data'],
      recentVerdicts: [],
      weakSkillIds: [],
      strongSkillIds: [],
      skillMasteryMap: {},
      recentActivityAt: '2026-12-28T12:00:00.000Z',
      updatedAt: '2026-12-28T12:00:00.000Z',
    });
    store.seed('auditLogs', 'audit-b-1', {
      id: 'audit-b-1',
      tenantId: 'college-b',
      actorId: 'admin-b-1',
      actorRole: Role.COLLEGE_ADMIN,
      action: 'TENANT_UPDATED',
      targetType: 'tenant',
      targetId: 'college-b',
      occurredAt: '2026-12-28T12:00:00.000Z',
    });

    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken: vi.fn((token: string) => {
        if (!token.endsWith('-jwt')) {
          return Promise.reject(new Error('auth/invalid-id-token'));
        }
        return Promise.resolve({ uid: token.replace(/-jwt$/, '') });
      }),
    } as unknown as admin.app.App['auth'] extends (...args: never[]) => infer R
      ? R
      : never);

    const fsService = store.asFirestoreService();
    const auditLogService = new AuditLogService(fsService);
    const tenantQuotaService = new TenantQuotaService(fsService);
    const usageMeteringService = {
      recordUsage: vi.fn().mockResolvedValue(undefined),
    } as unknown as UsageMeteringService;
    const queueService = {
      rosterImportsQueue: { add: vi.fn().mockResolvedValue({ id: 'job-r1' }) },
      judgeQueue: { add: vi.fn().mockResolvedValue({ id: 'job-j1' }) },
    } as unknown as QueueService;
    const storagePort = {
      putObject: vi.fn().mockResolvedValue(undefined),
      getSignedReadUrl: vi.fn().mockResolvedValue('https://example.local/file'),
    } as unknown as StoragePort;

    const academicsRepo = new AcademicsRepository(fsService);
    academicsService = new AcademicsService(
      academicsRepo,
      tenantQuotaService,
      auditLogService,
      queueService,
      storagePort,
    );
    const growthScoreService = new GrowthScoreService();
    const recommendationService = new RecommendationService(
      fsService,
      academicsRepo,
      auditLogService,
    );
    const analyticsService = new AnalyticsService(
      fsService,
      academicsRepo,
      academicsService,
      growthScoreService,
      recommendationService,
      auditLogService,
    );
    const submissionsRepo = new SubmissionsRepository(fsService);
    const submissionQueueService = new SubmissionQueueService(queueService);
    const runtimeRegistryService = {
      getEnabledRuntime: vi.fn().mockResolvedValue({
        languageId: 'python3',
        dockerImage: 'python:3.12-alpine',
        enabled: true,
      }),
    } as unknown as RuntimeRegistryService;
    const firebaseAdminMock = {
      getApp: () => ({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;
    realtimeGateway = new RealtimeGateway(firebaseAdminMock, fsService);
    const submissionsService = new SubmissionsService(
      submissionsRepo,
      runtimeRegistryService,
      submissionQueueService,
      tenantQuotaService,
      usageMeteringService,
      auditLogService,
      realtimeGateway,
      fsService,
    );

    const aiPolicyService = new AiPolicyService();
    const aiSignalsService = new AiSignalsService(fsService);
    const aiProvider: AiProviderPort = new MockAiProviderAdapter();
    const aiService = new AiService(
      fsService,
      aiPolicyService,
      tenantQuotaService,
      usageMeteringService,
      auditLogService,
      aiProvider,
    );

    Reflect.defineMetadata(
      'design:paramtypes',
      [AiService, AiSignalsService],
      AiController,
    );
    Reflect.defineMetadata(
      'design:paramtypes',
      [SubmissionsService],
      SubmissionsController,
    );
    const reflector = new Reflector();

    @Module({
      controllers: [
        AnalyticsController,
        Student360Controller,
        SubmissionsController,
        AiController,
        AuditLogsController,
        AcademicsController,
      ],
      providers: [
        { provide: Reflector, useValue: reflector },
        { provide: FirestoreService, useValue: fsService },
        { provide: FirebaseAdminService, useValue: firebaseAdminMock },
        { provide: AuditLogService, useValue: auditLogService },
        { provide: TenantQuotaService, useValue: tenantQuotaService },
        { provide: AcademicsRepository, useValue: academicsRepo },
        { provide: AcademicsService, useValue: academicsService },
        { provide: AnalyticsService, useValue: analyticsService },
        { provide: SubmissionsService, useValue: submissionsService },
        { provide: AiService, useValue: aiService },
        { provide: AiSignalsService, useValue: aiSignalsService },
        { provide: AI_PROVIDER_PORT, useValue: aiProvider },
        { provide: APP_FILTER, useClass: HttpExceptionFilter },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new FirebaseAuthGuard(reflector, firebaseAdminMock, fsService),
        },
        {
          provide: APP_GUARD,
          useFactory: () =>
            new TenantRbacGuard(reflector, fsService, auditLogService),
        },
      ],
    })
    class SecurityIsolationTestModule {}

    app = await NestFactory.create(SecurityIsolationTestModule);
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    httpServer = app.getHttpServer();
  }, 30_000);

  afterAll(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('(a) returns 403 Forbidden when College A student or Admin accesses guessed College B document IDs', async () => {
    // Student from College A trying to read College B submission ID while claiming College A tenant
    const stuSubRes = await request(httpServer as never)
      .get('/api/v1/submissions/sub-b-1')
      .set('Authorization', 'Bearer stu-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(stuSubRes.status).toBe(403);

    // College Admin from College A trying to read College B submission ID
    const adminSubRes = await request(httpServer as never)
      .get('/api/v1/submissions/sub-b-1')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(adminSubRes.status).toBe(403);

    // Student from College A requesting College B Student 360 snapshot under College A header -> 403
    const stu360Res = await request(httpServer as never)
      .get('/api/v1/students/stu-b-1/360')
      .set('Authorization', 'Bearer stu-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(stu360Res.status).toBe(403);

    // College Admin from College A cannot enumerate or view College B Student 360 snapshot
    const admin360Res = await request(httpServer as never)
      .get('/api/v1/students/stu-b-1/360')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect([403, 404]).toContain(admin360Res.status);

    // College Admin from College A targeting College B Student 360 with College B header -> 403
    const adminForged360Res = await request(httpServer as never)
      .get('/api/v1/students/stu-b-1/360')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-b');
    expect(adminForged360Res.status).toBe(403);

    // Positive control: Student A1 CAN read own submission in College A
    const ownSubRes = await request(httpServer as never)
      .get('/api/v1/submissions/sub-a-1')
      .set('Authorization', 'Bearer stu-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(ownSubRes.status).toBe(200);
  });

  it('(b) returns 403 Forbidden when College A student or Admin forges x-tenant-id: college-b', async () => {
    const forgedSubmissions = await request(httpServer as never)
      .get('/api/v1/submissions')
      .set('Authorization', 'Bearer stu-a-1-jwt')
      .set('x-tenant-id', 'college-b');
    expect(forgedSubmissions.status).toBe(403);

    const forgedOverview = await request(httpServer as never)
      .get('/api/v1/analytics/tenants/college-b/overview')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-b');
    expect(forgedOverview.status).toBe(403);

    const forgedAuditLogs = await request(httpServer as never)
      .get('/api/v1/audit-logs?tenantId=college-b')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-b');
    expect(forgedAuditLogs.status).toBe(403);
  });

  it('(c) returns 403 Forbidden when College A user/Admin attempts to export College B reports', async () => {
    const stuExportRes = await request(httpServer as never)
      .get('/api/v1/analytics/tenants/college-b/export?format=csv')
      .set('Authorization', 'Bearer stu-a-1-jwt')
      .set('x-tenant-id', 'college-b');
    expect(stuExportRes.status).toBe(403);

    const adminForgedRes = await request(httpServer as never)
      .get('/api/v1/analytics/tenants/college-b/export?format=csv')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-b');
    expect(adminForgedRes.status).toBe(403);

    // Path/header mismatch attempt with College A header targeting College B export URL -> 403
    const adminMismatchRes = await request(httpServer as never)
      .get('/api/v1/analytics/tenants/college-b/export?format=csv')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(adminMismatchRes.status).toBe(403);

    // Positive control: College B Admin exporting College B succeeds
    const validExportRes = await request(httpServer as never)
      .get('/api/v1/analytics/tenants/college-b/export?format=csv')
      .set('Authorization', 'Bearer admin-b-1-jwt')
      .set('x-tenant-id', 'college-b');
    expect(validExportRes.status).toBe(200);
    expect(validExportRes.text).toContain('college-b');
  });

  it('(d) blocks joining College B Socket.IO rooms over real WebSocket connections', async () => {
    const http = await import('node:http');
    const { Server } = await import('socket.io');
    const wsHttpServer = http.createServer();
    const ioServer = new Server(wsHttpServer, { cors: { origin: '*' } });
    realtimeGateway.server = ioServer;
    ioServer.on('connection', (socket: import('socket.io').Socket) => {
      socket.on(
        'submission:subscribe',
        async (
          payload: { tenantId: string; submissionId: string },
          ack?: (res: { ok: boolean; code?: string }) => void,
        ) => {
          const res = await realtimeGateway.handleSubscribeSubmission(
            socket,
            payload,
          );
          ack?.(res);
        },
      );
      void realtimeGateway.handleConnection(socket);
    });

    await new Promise<void>((resolve) => {
      wsHttpServer.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    const wsAddr = wsHttpServer.address() as { port: number };
    const wsBaseUrl = `http://127.0.0.1:${wsAddr.port}`;

    try {
      // 1. Handshake with College A JWT claiming College B tenantId -> rejected & disconnected
      const rejectedAuthError = await new Promise<{ code?: string }>((resolve) => {
        const client: ClientSocket = createSocketClient(wsBaseUrl, {
          transports: ['websocket'],
          auth: { token: 'stu-a-1-jwt', tenantId: 'college-b' },
          reconnection: false,
        });
        client.on('auth:error', (err: { code?: string }) => {
          client.disconnect();
          resolve(err);
        });
      });
      expect(rejectedAuthError.code).toBe('TENANT_ACCESS_DENIED');

      // 2. Authenticated College A socket cannot subscribe to College B submission rooms
      const crossRoomResult = await new Promise<{
        crossTenantAck: { ok: boolean; code?: string };
        sameHeaderCrossSubAck: { ok: boolean; code?: string };
      }>((resolve, reject) => {
        const client = createSocketClient(wsBaseUrl, {
          transports: ['websocket'],
          auth: { token: 'stu-a-1-jwt', tenantId: 'college-a' },
          reconnection: false,
        });
        client.on(RealtimeEventName.CONNECTION_READY, () => {
          client.emit(
            'submission:subscribe',
            { tenantId: 'college-b', submissionId: 'sub-b-1' },
            (crossTenantAck: { ok: boolean; code?: string }) => {
              client.emit(
                'submission:subscribe',
                { tenantId: 'college-a', submissionId: 'sub-b-1' },
                (sameHeaderCrossSubAck: { ok: boolean; code?: string }) => {
                  client.disconnect();
                  resolve({ crossTenantAck, sameHeaderCrossSubAck });
                },
              );
            },
          );
        });
        client.on('connect_error', reject);
      });

      expect(crossRoomResult.crossTenantAck.ok).toBe(false);
      expect(crossRoomResult.crossTenantAck.code).toBe('TENANT_ACCESS_DENIED');
      expect(crossRoomResult.sameHeaderCrossSubAck.ok).toBe(false);
      expect(crossRoomResult.sameHeaderCrossSubAck.code).toBe(
        'TENANT_ISOLATION_VIOLATION',
      );
    } finally {
      await new Promise<void>((resolve) => {
        ioServer.close(() => {
          wsHttpServer.close(() => {
            resolve();
          });
        });
      });
    }
  });

  it('(e) denies client reads/writes to hidden testSuites in firestore.rules and blocks reading another student private AI session (403)', async () => {
    // 1. Verify repository Firestore rules strictly block all client access to hidden testSuites
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = readFileSync(rulesPath, 'utf8');
    expect(rules).toMatch(
      /match \/testSuites\/\{suiteId\}\s*\{\s*allow read, write: if false;/,
    );
    expect(rules).toMatch(/match \/hiddenTestCases\/\{caseId\}\s*\{\s*allow read, write: if false;/);

    // 2. Same-tenant peer AI session access -> 403 Forbidden
    const peerSessionGet = await request(httpServer as never)
      .get('/api/v1/ai/sessions/ai-sess-a2-1')
      .set('Authorization', 'Bearer stu-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(peerSessionGet.status).toBe(403);

    const peerSessionPost = await request(httpServer as never)
      .post('/api/v1/ai/sessions/ai-sess-a2-1/messages')
      .set('Authorization', 'Bearer stu-a-1-jwt')
      .set('x-tenant-id', 'college-a')
      .send({ action: 'EXPLAIN_PROBLEM', message: 'Show other peer hints' });
    expect(peerSessionPost.status).toBe(403);

    // 3. Cross-tenant AI session access -> 403 Forbidden
    const crossTenantSession = await request(httpServer as never)
      .get('/api/v1/ai/sessions/ai-sess-b-1')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(crossTenantSession.status).toBe(403);
  });

  it('(f) revokes Mentor access immediately when assignment is deleted', async () => {
    // Mentor A initially has access to assigned Student A1 -> 200 OK
    const beforeRevokeRes = await request(httpServer as never)
      .get('/api/v1/students/stu-a-1/360')
      .set('Authorization', 'Bearer mentor-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(beforeRevokeRes.status).toBe(200);

    // Admin A revokes mentor assignment
    const revokeRes = await request(httpServer as never)
      .delete('/api/v1/tenants/college-a/mentor-assignments/assign-m-a')
      .set('Authorization', 'Bearer admin-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(revokeRes.status).toBe(200);

    // Immediate subsequent request MUST fail with 403 Forbidden
    const afterRevokeRes = await request(httpServer as never)
      .get('/api/v1/students/stu-a-1/360')
      .set('Authorization', 'Bearer mentor-a-1-jwt')
      .set('x-tenant-id', 'college-a');
    expect(afterRevokeRes.status).toBe(403);

    await expect(
      academicsService.assertMentorCanAccessStudent(
        'college-a',
        'mentor-a-1',
        'stu-a-1',
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
