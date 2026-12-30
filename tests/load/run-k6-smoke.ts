import 'reflect-metadata';
import {
  AccountStatus,
  ProblemStatus,
  ProblemVisibility,
  Role,
  TenantStatus,
} from '@fun-code/contracts';
import { type INestApplication, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import type { StoragePort } from '../../apps/api/src/common/ports/storage.port';
import type { FirebaseAdminService } from '../../apps/api/src/firebase/firebase-admin.service';
import type { LeaderboardRedisStore } from '../../apps/api/src/modules/competition/leaderboard-redis.store';
import type { QueueService } from '../../apps/api/src/queue/queue.service';
import { InMemorySecurityFirestore } from '../security/_harness/in-memory-firestore';

const TENANT_ID = 'college-load-a';
const STUDENT_ID = 'load-student';
const PROBLEM_ID = 'two-sum';
const PROBLEM_VERSION_ID = 'ver-1';
const LANGUAGE_ID = 'python-3.12';

function resolveK6Binary(): string {
  const candidates = [
    process.env['K6_BIN'],
    'C:\\Program Files\\k6\\k6.exe',
    'k6',
  ].filter((v): v is string => Boolean(v));
  for (const candidate of candidates) {
    if (candidate === 'k6' || existsSync(candidate)) {
      return candidate;
    }
  }
  return 'k6';
}

function patchFirebaseAdminAuthBeforeImports(): void {
  const require = createRequire(import.meta.url);
  const firebaseAdminPkg = require('../../apps/api/node_modules/firebase-admin') as {
    auth: () => { verifyIdToken: (token: string) => Promise<{ uid: string }> };
  };
  Object.defineProperty(firebaseAdminPkg, 'auth', {
    configurable: true,
    value: () => ({
      verifyIdToken: async (token: string) => ({
        uid: token.replace(/-jwt$/, ''),
      }),
    }),
  });
}

async function bootSafeLoadTarget(): Promise<{
  app: INestApplication;
  baseUrl: string;
}> {
  patchFirebaseAdminAuthBeforeImports();

  const [
    { HttpExceptionFilter },
    { FirestoreService },
    { FirebaseAdminService: FirebaseAdminServiceClass },
    { AcademicsRepository },
    { AcademicsService },
    { AiSignalsService },
    { AiController },
    { AiService },
    { AiPolicyService },
    { AI_PROVIDER_PORT },
    { MockAiProviderAdapter },
    { AnalyticsController, Student360Controller },
    { AnalyticsService },
    { CompetitionController },
    { CompetitionService },
    { FirebaseAuthGuard },
    { TenantRbacGuard },
    { IdentityAuthController },
    { IdentityAuthService },
    { GrowthScoreService },
    { RecommendationService },
    { AuditLogService },
    { RuntimeRegistryController },
    { RuntimeRegistryService },
    { SubmissionQueueService },
    { SubmissionsController },
    { SubmissionsRepository },
    { SubmissionsService },
    { TenantQuotaService },
    { RealtimeGateway },
  ] = await Promise.all([
    import('../../apps/api/src/common/filters/http-exception.filter'),
    import('../../apps/api/src/common/firestore/firestore.service'),
    import('../../apps/api/src/firebase/firebase-admin.service'),
    import('../../apps/api/src/modules/academics/academics.repository'),
    import('../../apps/api/src/modules/academics/academics.service'),
    import('../../apps/api/src/modules/ai/ai-signals.service'),
    import('../../apps/api/src/modules/ai/ai.controller'),
    import('../../apps/api/src/modules/ai/ai.service'),
    import('../../apps/api/src/modules/ai/policy/ai-policy.service'),
    import('../../apps/api/src/modules/ai/providers/ai-provider.port'),
    import('../../apps/api/src/modules/ai/providers/mock.adapter'),
    import('../../apps/api/src/modules/analytics/analytics.controller'),
    import('../../apps/api/src/modules/analytics/analytics.service'),
    import('../../apps/api/src/modules/competition/competition.controller'),
    import('../../apps/api/src/modules/competition/competition.service'),
    import('../../apps/api/src/modules/identity-auth/guards/firebase-auth.guard'),
    import('../../apps/api/src/modules/identity-auth/guards/tenant-rbac.guard'),
    import('../../apps/api/src/modules/identity-auth/identity-auth.controller'),
    import('../../apps/api/src/modules/identity-auth/identity-auth.service'),
    import('../../apps/api/src/modules/intelligence/growth-score.service'),
    import('../../apps/api/src/modules/intelligence/recommendation.service'),
    import('../../apps/api/src/modules/platform-ops/audit-log.service'),
    import('../../apps/api/src/modules/runtime-registry/runtime-registry.controller'),
    import('../../apps/api/src/modules/runtime-registry/runtime-registry.service'),
    import('../../apps/api/src/modules/submissions/submission-queue.service'),
    import('../../apps/api/src/modules/submissions/submissions.controller'),
    import('../../apps/api/src/modules/submissions/submissions.repository'),
    import('../../apps/api/src/modules/submissions/submissions.service'),
    import('../../apps/api/src/modules/tenants/tenant-quota.service'),
    import('../../apps/api/src/realtime/realtime.gateway'),
  ]);

  const store = new InMemorySecurityFirestore();
  store.seed('tenants', TENANT_ID, {
    id: TENANT_ID,
    name: 'Load Test College',
    slug: TENANT_ID,
    status: TenantStatus.ACTIVE,
    plan: 'enterprise',
    quotas: {
      submissions: 1_000_000,
      aiRequests: 1_000_000,
      activeUsers: 50_000,
      storageBytes: 50_000_000_000,
      computeSeconds: 5_000_000,
    },
  });
  store.seed('users', STUDENT_ID, {
    id: STUDENT_ID,
    email: 'load@college.edu',
    displayName: 'Load Test Student',
    status: AccountStatus.ACTIVE,
    defaultTenantId: TENANT_ID,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  store.seed(`tenants/${TENANT_ID}/memberships`, STUDENT_ID, {
    id: `${TENANT_ID}_${STUDENT_ID}`,
    tenantId: TENANT_ID,
    userId: STUDENT_ID,
    role: Role.STUDENT,
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  store.seed(`tenants/${TENANT_ID}/students`, STUDENT_ID, {
    id: STUDENT_ID,
    tenantId: TENANT_ID,
    userId: STUDENT_ID,
    registerNo: 'LOAD-001',
    email: 'load@college.edu',
    displayName: 'Load Test Student',
    status: AccountStatus.ACTIVE,
  });
  store.seed('problems', PROBLEM_ID, {
    id: PROBLEM_ID,
    tenantId: TENANT_ID,
    isPublic: true,
    status: ProblemStatus.PUBLISHED,
    visibility: ProblemVisibility.PUBLIC,
  });
  store.seed(`problems/${PROBLEM_ID}/versions`, PROBLEM_VERSION_ID, {
    id: PROBLEM_VERSION_ID,
    problemId: PROBLEM_ID,
    supportedLanguages: [LANGUAGE_ID],
    timeLimitMs: 2000,
    memoryLimitMb: 256,
  });
  store.seed('leaderboardSnapshots', `${TENANT_ID}_college_all`, {
    id: `${TENANT_ID}_college_all`,
    tenantId: TENANT_ID,
    scope: 'college',
    timeframe: 'all',
    version: 1,
    entries: {
      [STUDENT_ID]: {
        rank: 1,
        userId: STUDENT_ID,
        displayName: 'Load Test Student',
        collegeName: 'Load Test College',
        score: 1200,
      },
    },
  });

  const fsService = store.asFirestoreService();
  const auditLogService = new AuditLogService(fsService);
  const tenantQuotaService = new TenantQuotaService(fsService);
  const usageMeteringService = {
    recordUsage: async () => undefined,
  };
  const queueService = {
    rosterImportsQueue: {
      add: async () => ({ id: 'job-r-load' }),
    },
    judgeQueue: {
      add: async (_name: string, _data: unknown, opts?: { jobId?: string }) => ({
        id: opts?.jobId ?? 'job-j-load',
      }),
      getJob: async () => null,
    },
  } as unknown as QueueService;
  const storagePort = {
    putObject: async () => undefined,
    getSignedReadUrl: async () => 'https://example.local/load',
  } as unknown as StoragePort;
  const firebaseAdminMock = {
    getApp: () => ({ name: '[DEFAULT]' }),
  } as unknown as FirebaseAdminService;

  const identityAuthService = new IdentityAuthService(
    fsService,
    firebaseAdminMock,
    auditLogService,
  );
  const runtimeRegistryService = new RuntimeRegistryService(
    fsService,
    auditLogService,
  );
  const academicsRepo = new AcademicsRepository(fsService);
  const academicsService = new AcademicsService(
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
  const offlineRedisStore = {
    zrevrangeWithScores: async () => ({ available: false, entries: [] }),
    zadd: async () => ({ available: false, rank: 1 }),
  } as unknown as LeaderboardRedisStore;
  const aiProvider = new MockAiProviderAdapter();
  const aiService = new AiService(
    fsService,
    new AiPolicyService(),
    tenantQuotaService,
    usageMeteringService as never,
    auditLogService,
    aiProvider,
  );
  const aiSignalsService = new AiSignalsService(fsService);

  Reflect.defineMetadata(
    'design:paramtypes',
    [FirebaseAdminServiceClass, FirestoreService],
    RealtimeGateway,
  );
  Reflect.defineMetadata('design:paramtypes', [IdentityAuthService], IdentityAuthController);
  Reflect.defineMetadata('design:paramtypes', [RuntimeRegistryService], RuntimeRegistryController);
  Reflect.defineMetadata('design:paramtypes', [SubmissionsService], SubmissionsController);
  Reflect.defineMetadata('design:paramtypes', [CompetitionService], CompetitionController);
  Reflect.defineMetadata('design:paramtypes', [AiService, AiSignalsService], AiController);

  const reflector = new Reflector();

  @Module({
    controllers: [
      IdentityAuthController,
      RuntimeRegistryController,
      SubmissionsController,
      Student360Controller,
      AnalyticsController,
      CompetitionController,
      AiController,
    ],
    providers: [
      { provide: Reflector, useValue: reflector },
      { provide: FirestoreService, useValue: fsService },
      { provide: FirebaseAdminServiceClass, useValue: firebaseAdminMock },
      RealtimeGateway,
      { provide: AuditLogService, useValue: auditLogService },
      { provide: TenantQuotaService, useValue: tenantQuotaService },
      { provide: IdentityAuthService, useValue: identityAuthService },
      { provide: RuntimeRegistryService, useValue: runtimeRegistryService },
      { provide: AnalyticsService, useValue: analyticsService },
      {
        provide: SubmissionsService,
        inject: [RealtimeGateway],
        useFactory: (gw: InstanceType<typeof RealtimeGateway>) =>
          new SubmissionsService(
            submissionsRepo,
            runtimeRegistryService,
            submissionQueueService,
            tenantQuotaService,
            usageMeteringService as never,
            auditLogService,
            gw,
            fsService,
          ),
      },
      {
        provide: CompetitionService,
        inject: [RealtimeGateway],
        useFactory: (gw: InstanceType<typeof RealtimeGateway>) =>
          new CompetitionService(
            fsService,
            offlineRedisStore,
            gw,
            auditLogService,
          ),
      },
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
  class K6SmokeBackendModule {}

  const app = await NestFactory.create(K6SmokeBackendModule, {
    logger: ['error', 'warn'],
  });
  app.use(
    (
      req: { method: string; url: string },
      res: { statusCode: number; on: (event: string, cb: () => void) => void },
      next: () => void,
    ) => {
      res.on('finish', () => {
        if (res.statusCode >= 400) {
          console.error(`HTTP_ERR ${req.method} ${req.url} -> ${res.statusCode}`);
        }
      });
      next();
    },
  );
  app.setGlobalPrefix('api/v1');
  app.useWebSocketAdapter(new IoAdapter(app));
  await app.listen(0, '127.0.0.1');
  const addr = (
    app.getHttpServer() as { address: () => { port: number } }
  ).address();
  return {
    app,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function verifySmokeEndpoints(baseUrl: string): Promise<void> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${STUDENT_ID}-jwt`,
    'x-tenant-id': TENANT_ID,
    'Content-Type': 'application/json',
  };
  const probes: Array<{ name: string; url: string; init?: RequestInit }> = [
    { name: 'GET /me', url: `${baseUrl}/api/v1/me`, init: { headers } },
    {
      name: 'GET /runtimes',
      url: `${baseUrl}/api/v1/runtimes`,
      init: { headers },
    },
    {
      name: 'GET /submissions',
      url: `${baseUrl}/api/v1/submissions?limit=20`,
      init: { headers },
    },
    {
      name: 'GET /students/:id/360',
      url: `${baseUrl}/api/v1/students/${STUDENT_ID}/360`,
      init: { headers },
    },
    {
      name: 'GET /leaderboards/college',
      url: `${baseUrl}/api/v1/leaderboards/college?timeframe=all`,
      init: { headers },
    },
    {
      name: 'POST /ai/signals',
      url: `${baseUrl}/api/v1/ai/signals`,
      init: {
        method: 'POST',
        headers,
        body: JSON.stringify({
          eventType: 'PASTE',
          sizeBucket: 'SMALL',
          problemId: PROBLEM_ID,
          taskMode: 'PRACTICE',
          timestamp: new Date().toISOString(),
        }),
      },
    },
    {
      name: 'POST /ai/sessions',
      url: `${baseUrl}/api/v1/ai/sessions`,
      init: {
        method: 'POST',
        headers,
        body: JSON.stringify({ problemId: PROBLEM_ID, taskMode: 'PRACTICE' }),
      },
    },
    {
      name: 'POST /submissions',
      url: `${baseUrl}/api/v1/submissions`,
      init: {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': `preflight-${Date.now()}` },
        body: JSON.stringify({
          problemId: PROBLEM_ID,
          problemVersionId: PROBLEM_VERSION_ID,
          languageId: LANGUAGE_ID,
          sourceCode: 'import sys\nprint("0 1")\n',
        }),
      },
    },
  ];

  let createdAiSessionId: string | null = null;
  for (const probe of probes) {
    const res = await fetch(probe.url, probe.init);
    const text = await res.text();
    if (!res.ok) {
      console.error(`Preflight FAIL [${probe.name}] HTTP ${res.status}: ${text}`);
    } else {
      console.log(`Preflight OK [${probe.name}] HTTP ${res.status}`);
      if (probe.name === 'POST /ai/sessions') {
        try {
          createdAiSessionId = (JSON.parse(text) as { id?: string }).id ?? null;
        } catch {
          createdAiSessionId = null;
        }
      }
    }
  }
  if (createdAiSessionId) {
    const msgRes = await fetch(
      `${baseUrl}/api/v1/ai/sessions/${createdAiSessionId}/messages`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'PROGRESSIVE_HINT',
          message: 'Can I get a hint for Two Sum?',
          requestedHintLevel: 2,
        }),
      },
    );
    const msgText = await msgRes.text();
    if (!msgRes.ok) {
      console.error(
        `Preflight FAIL [POST /ai/sessions/:id/messages] HTTP ${msgRes.status}: ${msgText}`,
      );
    } else {
      console.log(`Preflight OK [POST /ai/sessions/:id/messages] HTTP ${msgRes.status}`);
    }
  }
}

async function main(): Promise<void> {
  const { app, baseUrl } = await bootSafeLoadTarget();
  const k6Bin = resolveK6Binary();
  const summaryPath = path.join(os.tmpdir(), 'funcode-k6-smoke-report.md');
  const scriptPath = path.resolve(
    process.cwd(),
    '../../tests/load/funcode-5k-load.k6.js',
  );
  const effectiveScriptPath = existsSync(scriptPath)
    ? scriptPath
    : path.resolve(process.cwd(), 'tests/load/funcode-5k-load.k6.js');

  console.log(`Booted safe NestJS API + Socket.IO target at ${baseUrl}`);
  await verifySmokeEndpoints(baseUrl);
  console.log(`Executing k6 smoke script via: ${k6Bin}`);

  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      const child = spawn(k6Bin, ['run', effectiveScriptPath], {
        stdio: 'inherit',
        env: {
          ...process.env,
          BASE_URL: baseUrl,
          TENANT_ID,
          AUTH_TOKEN: `${STUDENT_ID}-jwt`,
          STUDENT_ID,
          PROBLEM_ID,
          PROBLEM_VERSION_ID,
          LANGUAGE_ID,
          SCALE_FACTOR: process.env['K6_SMOKE_SCALE'] ?? '0.004',
          STAGE_RAMP_UP_1: '2s',
          STAGE_RAMP_UP_2: '3s',
          STAGE_HOLD: '4s',
          STAGE_RAMP_DOWN: '2s',
          SUMMARY_PATH: summaryPath,
        },
      });
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? 1));
    });
    if (exitCode !== 0) {
      process.exitCode = exitCode;
    }
  } finally {
    await app.close();
  }
}

void main();
