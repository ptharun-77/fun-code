/**
 * S5.4 Playwright End-to-End Core Flows (SRS §21.3)
 *
 * Boundary between real frontend integration and test doubles in this file:
 * - REAL: Full `apps/web` Vite SPA, React Router guards, AuthContext session state,
 *   RealtimeContext (`socket.io-client`), React Query cache & invalidation, and UI forms.
 * - MOCKED / TEST HARNESS:
 *   1. Firebase Identity Toolkit / Secure Token HTTP endpoints (Playwright `page.route`).
 *   2. Local in-process Node HTTP + Socket.IO test backend (`127.0.0.1:13001`) in place of
 *      the live NestJS API, Firestore, Redis, and BullMQ/judge-worker services.
 *   3. Because Problem CMS (`/admin/problems` & `problemBundle` loading) is not yet merged
 *      into `dev`, `/problems` disables Submit (`canSubmit` requires `problemBundle`), so Step 3
 *      verifies Run feedback and live Socket.IO status while Step 6 exercises the merged
 *      `/admin/tenants` Suspend/Restore status toggle.
 */
import {
  AccountStatus,
  RealtimeEventName,
  Role,
  SubmissionStatus,
  TenantStatus,
  Verdict,
} from '@fun-code/contracts';
import { expect, test, type Page } from '@playwright/test';
import * as http from 'node:http';
import { Server as SocketIOServer, type Socket as ServerSocket } from 'socket.io';

const E2E_API_PORT = 13001;
const E2E_TENANT_ID = 'college-e2e';

interface HarnessState {
  currentEmail: string;
  tenantStatus: TenantStatus;
  aiHintLevel: number;
  aiMessages: Array<{
    id: string;
    role: 'user' | 'assistant';
    action: string;
    contentMarkdown: string;
    hintLevel: number;
    hintLevelLabel: string;
    solutionDisclosure: boolean;
    createdAt: string;
  }>;
  submissions: Array<Record<string, unknown>>;
}

function createE2eBackend() {
  const state: HarnessState = {
    currentEmail: 'student@college-e2e.edu',
    tenantStatus: TenantStatus.ACTIVE,
    aiHintLevel: 2,
    aiMessages: [],
    submissions: [
      {
        id: 'sub-e2e-prev-1',
        tenantId: E2E_TENANT_ID,
        userId: 'stu-e2e-1',
        problemId: 'prob-two-sum',
        problemVersionId: 'ver-1',
        languageId: 'python3',
        sourceCode: 'def two_sum(nums, target):\n    return [0, 1]\n',
        mode: 'submit',
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.ACCEPTED,
        executionTimeMs: 14,
        memoryUsedKb: 9200,
        createdAt: '2026-12-28T10:00:00.000Z',
        updatedAt: '2026-12-28T10:00:02.000Z',
      },
    ],
  };

  let ioServer: SocketIOServer;

  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type,Authorization,x-tenant-id,Idempotency-Key',
    );

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://127.0.0.1:${E2E_API_PORT}`);
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      const authHeader = req.headers['authorization'] ?? '';
      const isAdmin =
        authHeader.includes('admin') || state.currentEmail.startsWith('admin');

      const sendJson = (status: number, payload: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      if (url.pathname === '/api/v1/me' && req.method === 'GET') {
        if (isAdmin) {
          sendJson(200, {
            user: {
              id: 'padmin-e2e-1',
              email: 'admin@college-e2e.edu',
              displayName: 'Platform Admin',
              status: AccountStatus.ACTIVE,
              globalRole: Role.PLATFORM_ADMIN,
              defaultTenantId: E2E_TENANT_ID,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
            memberships: [],
          });
          return;
        }
        sendJson(200, {
          user: {
            id: 'stu-e2e-1',
            email: 'student@college-e2e.edu',
            displayName: 'Riya Patel',
            status: AccountStatus.ACTIVE,
            defaultTenantId: E2E_TENANT_ID,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          memberships: [
            {
              id: `${E2E_TENANT_ID}_stu-e2e-1`,
              tenantId: E2E_TENANT_ID,
              userId: 'stu-e2e-1',
              role: Role.STUDENT,
              status: AccountStatus.ACTIVE,
              department: 'CSE',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        });
        return;
      }

      if (url.pathname === '/api/v1/runtimes' && req.method === 'GET') {
        sendJson(200, [
          {
            languageId: 'python3',
            displayName: 'Python 3',
            version: '3.12',
            memoryMb: 256,
            timeoutMs: 4000,
            enabled: true,
            starterTemplate:
              'def two_sum(nums, target):\n    seen = {}\n    for i, n in enumerate(nums):\n        if target - n in seen:\n            return [seen[target - n], i]\n        seen[n] = i\n    return []\n',
          },
        ]);
        return;
      }

      if (url.pathname === '/api/v1/submissions' && req.method === 'GET') {
        sendJson(200, {
          items: state.submissions,
          nextCursor: null,
        });
        return;
      }

      if (url.pathname === '/api/v1/submissions' && req.method === 'POST') {
        const subId = `sub-e2e-${Date.now()}`;
        const submission = {
          id: subId,
          tenantId: E2E_TENANT_ID,
          userId: 'stu-e2e-1',
          problemId: String(body['problemId'] ?? 'prob-two-sum'),
          problemVersionId: String(body['problemVersionId'] ?? 'ver-1'),
          languageId: String(body['languageId'] ?? 'python3'),
          sourceCode: String(body['sourceCode'] ?? ''),
          mode: 'submit',
          status: SubmissionStatus.QUEUED,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        state.submissions.unshift(submission);
        sendJson(202, { submission, jobId: `job-${subId}` });

        setTimeout(() => {
          ioServer.to(`submission:${E2E_TENANT_ID}:${subId}`).emit(
            RealtimeEventName.SUBMISSION_RESULT,
            {
              submissionId: subId,
              tenantId: E2E_TENANT_ID,
              userId: 'stu-e2e-1',
              status: SubmissionStatus.COMPLETED,
              verdict: Verdict.ACCEPTED,
              executionTimeMs: 18,
              memoryUsedKb: 9600,
              updatedAt: new Date().toISOString(),
            },
          );
        }, 150);
        return;
      }

      if (url.pathname === '/api/v1/ai/sessions' && req.method === 'POST') {
        sendJson(201, {
          id: 'ai-e2e-sess-1',
          tenantId: E2E_TENANT_ID,
          userId: 'stu-e2e-1',
          problemId: String(body['problemId'] ?? 'two-sum'),
          taskMode: String(body['taskMode'] ?? 'PRACTICE'),
          policyLevel: 'FULL',
          currentHintLevel: state.aiHintLevel,
          totalTokensUsed: 0,
          messageCount: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      if (
        url.pathname === '/api/v1/ai/sessions/ai-e2e-sess-1/messages' &&
        req.method === 'POST'
      ) {
        state.aiHintLevel = Math.min(8, state.aiHintLevel + 1);
        const now = new Date().toISOString();
        const userMessage = {
          id: `u-msg-${Date.now()}`,
          sessionId: 'ai-e2e-sess-1',
          tenantId: E2E_TENANT_ID,
          userId: 'stu-e2e-1',
          role: 'user' as const,
          action: String(body['action'] ?? 'PROGRESSIVE_HINT'),
          contentMarkdown: String(body['message'] ?? ''),
          hintLevel: state.aiHintLevel,
          hintLevelLabel: 'Concept hint',
          solutionDisclosure: false,
          createdAt: now,
        };
        const assistantMessage = {
          id: `a-msg-${Date.now()}`,
          sessionId: 'ai-e2e-sess-1',
          tenantId: E2E_TENANT_ID,
          userId: 'stu-e2e-1',
          role: 'assistant' as const,
          action: String(body['action'] ?? 'PROGRESSIVE_HINT'),
          contentMarkdown:
            'Consider storing each seen value in a hash map so you can look up `target - current` in O(1) time.',
          hintLevel: state.aiHintLevel,
          hintLevelLabel: 'Concept hint',
          solutionDisclosure: false,
          createdAt: now,
        };
        sendJson(201, {
          session: {
            id: 'ai-e2e-sess-1',
            currentHintLevel: state.aiHintLevel,
            policyLevel: 'FULL',
          },
          userMessage,
          assistantMessage,
          policyRefusal: false,
        });
        return;
      }

      if (url.pathname === '/api/v1/ai/signals' && req.method === 'POST') {
        sendJson(201, {
          eventId: 'sig-1',
          recorded: true,
          mode: 'COACHING',
          coachingPrompt: 'Walk through how each helper step connects.',
          autoPenaltyApplied: false,
        });
        return;
      }

      if (url.pathname.startsWith('/api/v1/leaderboards/') && req.method === 'GET') {
        const scope = url.pathname.split('/').pop() ?? 'global';
        sendJson(200, {
          scope: scope.toUpperCase(),
          timeframe: url.searchParams.get('timeframe') ?? 'all',
          source: 'redis-e2e-zset',
          entries: [
            {
              rank: 1,
              userId: 'stu-e2e-1',
              displayName: 'Riya Patel',
              collegeName: 'MIT Engineering E2E',
              score: 1840,
            },
            {
              rank: 2,
              userId: 'stu-e2e-2',
              displayName: 'Arjun Nair',
              collegeName: 'MIT Engineering E2E',
              score: 1715,
            },
          ],
        });
        return;
      }

      if (url.pathname === '/api/v1/tenants' && req.method === 'GET') {
        sendJson(200, {
          items: [
            {
              id: E2E_TENANT_ID,
              name: 'MIT Engineering E2E',
              slug: 'mit-e2e',
              status: state.tenantStatus,
              plan: 'college-pro',
              settings: {},
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: new Date().toISOString(),
            },
          ],
          nextCursor: null,
        });
        return;
      }

      if (
        url.pathname === `/api/v1/tenants/${E2E_TENANT_ID}/usage` &&
        req.method === 'GET'
      ) {
        sendJson(200, {
          tenantId: E2E_TENANT_ID,
          periodKey: '2026-12',
          plan: 'college-pro',
          usage: {
            id: `${E2E_TENANT_ID}_2026-12`,
            tenantId: E2E_TENANT_ID,
            periodKey: '2026-12',
            activeUsersCount: 120,
            submissionsCount: 640,
            aiRequestsCount: 250,
            storageBytesUsed: 1024 * 1024,
            computeSecondsUsed: 300,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: new Date().toISOString(),
          },
          quotas: {
            activeUsers: 5000,
            submissions: 25000,
            aiRequests: 10000,
            storageBytes: 5 * 1024 * 1024 * 1024,
            computeSeconds: 18000,
          },
          utilizationPercent: {
            activeUsers: 2.4,
            submissions: 2.56,
            aiRequests: 2.5,
            storageBytes: 0.02,
            computeSeconds: 1.67,
          },
        });
        return;
      }

      if (
        url.pathname === `/api/v1/tenants/${E2E_TENANT_ID}/status` &&
        req.method === 'POST'
      ) {
        const nextStatus = body['status'] as TenantStatus;
        state.tenantStatus = nextStatus;
        sendJson(200, {
          id: E2E_TENANT_ID,
          name: 'MIT Engineering E2E',
          slug: 'mit-e2e',
          status: state.tenantStatus,
          plan: 'college-pro',
          settings: {},
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      if (
        url.pathname === '/api/v1/certificates/verify/cert-two-sum-1' &&
        req.method === 'GET'
      ) {
        sendJson(200, {
          certificateId: 'cert-two-sum-1',
          studentName: 'Riya Patel',
          collegeName: 'MIT Engineering E2E',
          courseName: 'DSA Foundations — Two Sum & Arrays',
          issuedAt: '2026-12-28T00:00:00.000Z',
          status: 'ACTIVE',
          downloadUrl: '/api/v1/certificates/verify/cert-two-sum-1/pdf',
        });
        return;
      }

      sendJson(200, { items: [] });
    });
  });

  ioServer = new SocketIOServer(server, {
    cors: { origin: '*' },
  });

  ioServer.on('connection', (socket: ServerSocket) => {
    socket.on(
      'submission:subscribe',
      (
        payload: { tenantId: string; submissionId: string },
        ack?: (res: { ok: boolean; room?: string }) => void,
      ) => {
        const room = `submission:${payload.tenantId}:${payload.submissionId}`;
        void socket.join(room);
        ack?.({ ok: true, room });
      },
    );

    socket.emit(RealtimeEventName.CONNECTION_READY, {
      socketId: socket.id,
      connectedAt: new Date().toISOString(),
    });
  });

  return {
    state,
    start: () =>
      new Promise<void>((resolve) => {
        server.listen(E2E_API_PORT, '127.0.0.1', () => {
          resolve();
        });
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        ioServer.close(() => {
          server.close(() => {
            resolve();
          });
        });
      }),
  };
}

async function setupFirebaseAuthRouteMock(
  page: Page,
  state: HarnessState,
): Promise<void> {
  let signedInEmail = 'student@college-e2e.edu';

  await page.route('https://identitytoolkit.googleapis.com/**', async (route) => {
    const url = route.request().url();
    const postRaw = route.request().postData() ?? '{}';
    const payload = JSON.parse(postRaw) as Record<string, unknown>;

    if (url.includes('accounts:signInWithPassword')) {
      signedInEmail = String(payload['email'] ?? 'student@college-e2e.edu');
      state.currentEmail = signedInEmail;
      const isAdmin = signedInEmail.startsWith('admin');
      const localId = isAdmin ? 'padmin-e2e-1' : 'stu-e2e-1';
      const token = isAdmin ? 'e2e-admin-jwt' : 'e2e-student-jwt';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#VerifyPasswordResponse',
          localId,
          email: signedInEmail,
          displayName: isAdmin ? 'Platform Admin' : 'Riya Patel',
          idToken: token,
          registered: true,
          refreshToken: `${localId}-refresh`,
          expiresIn: '3600',
        }),
      });
      return;
    }

    if (url.includes('accounts:lookup')) {
      const isAdmin = signedInEmail.startsWith('admin');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#GetAccountInfoResponse',
          users: [
            {
              localId: isAdmin ? 'padmin-e2e-1' : 'stu-e2e-1',
              email: signedInEmail,
              displayName: isAdmin ? 'Platform Admin' : 'Riya Patel',
              emailVerified: true,
            },
          ],
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });

  await page.route('https://securetoken.googleapis.com/**', async (route) => {
    const isAdmin = signedInEmail.startsWith('admin');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: isAdmin ? 'e2e-admin-jwt' : 'e2e-student-jwt',
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: isAdmin ? 'padmin-e2e-1-refresh' : 'stu-e2e-1-refresh',
        id_token: isAdmin ? 'e2e-admin-jwt' : 'e2e-student-jwt',
        user_id: isAdmin ? 'padmin-e2e-1' : 'stu-e2e-1',
        project_id: 'funcode-e2e',
      }),
    });
  });
}

test.describe('S5.4 Playwright End-to-End Core Flows (SRS §21.3)', () => {
  const backend = createE2eBackend();

  test.beforeAll(async () => {
    await backend.start();
  });

  test.afterAll(async () => {
    await backend.stop();
  });

  test('executes full Landing -> Login -> Student Dashboard -> Workspace & Live Socket -> AI Coach Hint -> Leaderboard -> Admin Action Toggle -> Public Certificate Verification journey', async ({
    page,
  }) => {
    await setupFirebaseAuthRouteMock(page, backend.state);

    // 1. Landing Page -> Login
    await page.goto('/');
    await expect(page.getByText('FUN CODE').first()).toBeVisible();
    await page.getByRole('link', { name: /Login|Sign In/i }).first().click();
    await expect(page).toHaveURL(/\/login$/);

    // 2. Login as Student -> redirects to Student Dashboard
    await page.getByLabel('Email address').fill('student@college-e2e.edu');
    await page.getByLabel('Password', { exact: true }).fill('StrongPass123!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
    await expect(page.getByText(/Welcome back, Riya/i)).toBeVisible();

    // 3. Navigate to Coding Workspace (/problems) -> live runtime + WebSocket Ready
    await page.getByRole('link', { name: 'Problems' }).first().click();
    await expect(page).toHaveURL(/\/problems$/);
    await expect(
      page.getByRole('combobox', { name: 'Programming language' }),
    ).toHaveValue('python3', { timeout: 10_000 });
    await expect(
      page.getByText('Live', { exact: true }).first(),
    ).toBeVisible({ timeout: 10_000 });

    // Trigger Run to verify sample execution feedback cleanly, then navigate to AI Mentor
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByRole('tab', { name: 'Result' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.getByRole('link', { name: /AI Mentor/i }).first().click();
    await expect(page).toHaveURL(/\/ai-mentor$/);

    // 4. AI Coach Hint progression via real POST /api/v1/ai/sessions + messages
    await expect(page.getByText(/Level 2\/8/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Ask for Next Hint Level/i }).click();
    await expect(
      page.getByText(/storing each seen value in a hash map/i),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Level 3\/8/i).first()).toBeVisible();

    // 5. Leaderboard live API verification & scope toggle
    await page.goto('/leaderboard');
    await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible();
    await page.getByRole('tab', { name: 'College' }).click();
    await expect(page.getByText('Riya Patel').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('1,840').or(page.getByText('1840'))).toBeVisible();

    // 6. Admin status toggle flow (Sign out via UserMenu -> log in as Platform Admin -> suspend & restore on /admin/tenants)
    await page.goto('/dashboard');
    await page.getByRole('button', { name: /Account menu for Riya Patel/i }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/$|\/login$/, { timeout: 10_000 });
    await page.goto('/login');
    await page.getByLabel('Email address').fill('admin@college-e2e.edu');
    await page.getByLabel('Password', { exact: true }).fill('AdminPass123!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });

    await page.goto('/admin/tenants');
    await expect(page.getByText('MIT Engineering E2E')).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole('button', { name: 'Suspend' }).first().click();
    await page
      .getByPlaceholder('Document reason for tenant status transition...')
      .fill('E2E status toggle test');
    await page.getByRole('button', { name: /Confirm/i }).click();
    await expect(page.getByText('SUSPENDED', { exact: true }).first()).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole('button', { name: 'Restore' }).first().click();
    await page
      .getByPlaceholder('Document reason for tenant status transition...')
      .fill('E2E restore toggle test');
    await page.getByRole('button', { name: /Confirm/i }).click();
    await expect(page.getByText('ACTIVE', { exact: true }).first()).toBeVisible({
      timeout: 10_000,
    });

    // 7. Public Certificate QR Verification page
    await page.goto('/certificates/verify/cert-two-sum-1');
    await expect(page.getByText('Certificate Verified')).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('Riya Patel')).toBeVisible();
    await expect(page.getByText('ACTIVE')).toBeVisible();
    await expect(page.getByRole('link', { name: /Download PDF/i })).toBeVisible();
  });
});
