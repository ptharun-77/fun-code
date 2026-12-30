import { check, group, sleep } from 'k6';
import http from 'k6/http';
import { Rate, Trend } from 'k6/metrics';
import ws from 'k6/ws';

/**
 * SRS §21.2 — 5,000 Virtual User Load & Burst Validation Script (k6)
 *
 * Traffic profile at 5,000 VUs (configurable via SCALE_FACTOR, default 1.0):
 *  - 60% (3,000 VUs): Active dashboard, student 360 & problem catalog readers
 *  - 20% (1,000 VUs): Leaderboard + Socket.IO WebSocket listeners
 *  - 15% (  750 VUs): Active IDE editor, autosave & AI Coach hint users
 *  -  5% (  250 VUs): Burst code submissions (100+ req/burst)
 *
 * Release gate thresholds (SRS §21.2):
 *  - Non-analytics API p95 < 300ms
 *  - Error rate < 1%
 *  - Submission queue ack p95 < 500ms
 */

const SCALE = Number(__ENV.SCALE_FACTOR || '1');
const STAGE_RAMP_UP_1 = __ENV.STAGE_RAMP_UP_1 || '1m';
const STAGE_RAMP_UP_2 = __ENV.STAGE_RAMP_UP_2 || '2m';
const STAGE_HOLD = __ENV.STAGE_HOLD || '3m';
const STAGE_RAMP_DOWN = __ENV.STAGE_RAMP_DOWN || '1m';
const SUMMARY_PATH = __ENV.SUMMARY_PATH || 'tests/load/load-report.md';
const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const WS_URL = (__ENV.WS_URL || BASE_URL.replace(/^http/, 'ws')).replace(/\/+$/, '');
const TENANT_ID = __ENV.TENANT_ID || 'college-load-a';
const AUTH_TOKEN = __ENV.AUTH_TOKEN || 'load-student-jwt';
const PROBLEM_ID = __ENV.PROBLEM_ID || 'two-sum';
const PROBLEM_VERSION_ID = __ENV.PROBLEM_VERSION_ID || 'ver-1';
const LANGUAGE_ID = __ENV.LANGUAGE_ID || 'python-3.12';

const scaledVUs = (target) => Math.max(1, Math.round(target * SCALE));

export const nonAnalyticsApiDuration = new Trend('non_analytics_api_duration', true);
export const submissionQueueAckDuration = new Trend('submission_queue_ack_duration', true);
export const aiCoachingDuration = new Trend('ai_coaching_duration', true);
export const wsConnectionSuccess = new Rate('ws_connection_success');

export const options = {
  scenarios: {
    // 60% — 3,000 VUs reading dashboard, profile & problem endpoints
    dashboard_problem_readers: {
      executor: 'ramping-vus',
      exec: 'dashboardProblemReaderFlow',
      startVUs: 0,
      stages: [
        { duration: STAGE_RAMP_UP_1, target: scaledVUs(1000) },
        { duration: STAGE_RAMP_UP_2, target: scaledVUs(3000) },
        { duration: STAGE_HOLD, target: scaledVUs(3000) },
        { duration: STAGE_RAMP_DOWN, target: 0 },
      ],
      gracefulRampDown: '15s',
    },

    // 20% — 1,000 VUs streaming leaderboard / submission Socket.IO updates
    leaderboard_ws_listeners: {
      executor: 'ramping-vus',
      exec: 'leaderboardWebSocketFlow',
      startVUs: 0,
      stages: [
        { duration: STAGE_RAMP_UP_1, target: scaledVUs(400) },
        { duration: STAGE_RAMP_UP_2, target: scaledVUs(1000) },
        { duration: STAGE_HOLD, target: scaledVUs(1000) },
        { duration: STAGE_RAMP_DOWN, target: 0 },
      ],
      gracefulRampDown: '15s',
    },

    // 15% — 750 VUs using editor runtimes, AI hints & signal telemetry
    active_editor_users: {
      executor: 'ramping-vus',
      exec: 'activeEditorFlow',
      startVUs: 0,
      stages: [
        { duration: STAGE_RAMP_UP_1, target: scaledVUs(250) },
        { duration: STAGE_RAMP_UP_2, target: scaledVUs(750) },
        { duration: STAGE_HOLD, target: scaledVUs(750) },
        { duration: STAGE_RAMP_DOWN, target: 0 },
      ],
      gracefulRampDown: '15s',
    },

    // 5% — 250 VUs burst code submissions (100+ req/burst at peak)
    burst_code_submissions: {
      executor: 'ramping-vus',
      exec: 'burstSubmissionFlow',
      startVUs: 0,
      stages: [
        { duration: STAGE_RAMP_UP_1, target: scaledVUs(100) },
        { duration: STAGE_RAMP_UP_2, target: scaledVUs(250) },
        { duration: STAGE_HOLD, target: scaledVUs(250) },
        { duration: STAGE_RAMP_DOWN, target: 0 },
      ],
      gracefulRampDown: '15s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    non_analytics_api_duration: ['p(95)<300'],
    submission_queue_ack_duration: ['p(95)<500'],
    ws_connection_success: ['rate>0.99'],
  },
};

function authHeaders(extra = {}) {
  return Object.assign(
    {
      Authorization: `Bearer ${AUTH_TOKEN}`,
      'x-tenant-id': TENANT_ID,
      'Content-Type': 'application/json',
    },
    extra,
  );
}

// 1. 60% Reader Flow
export function dashboardProblemReaderFlow() {
  group('reader_profile_and_problems', () => {
    const meRes = http.get(`${BASE_URL}/api/v1/me`, {
      headers: authHeaders(),
      tags: { endpoint: 'me' },
    });
    nonAnalyticsApiDuration.add(meRes.timings.duration);
    check(meRes, { 'GET /me status 200': (r) => r.status === 200 });
    const authenticatedUserId =
      (__ENV.STUDENT_ID || '').trim() ||
      (meRes.status === 200 && meRes.json('user.id')) ||
      'load-student';

    const runtimesRes = http.get(`${BASE_URL}/api/v1/runtimes`, {
      headers: authHeaders(),
      tags: { endpoint: 'runtimes' },
    });
    nonAnalyticsApiDuration.add(runtimesRes.timings.duration);
    check(runtimesRes, { 'GET /runtimes status 200': (r) => r.status === 200 });

    const listSubRes = http.get(`${BASE_URL}/api/v1/submissions?limit=20`, {
      headers: authHeaders(),
      tags: { endpoint: 'submissions_list' },
    });
    nonAnalyticsApiDuration.add(listSubRes.timings.duration);
    check(listSubRes, { 'GET /submissions status 200': (r) => r.status === 200 });

    // Materialized dashboard read (scoped to authenticated user for 200 OK)
    const overviewRes = http.get(
      `${BASE_URL}/api/v1/students/${authenticatedUserId}/360`,
      {
        headers: authHeaders(),
        tags: { endpoint: 'student_360' },
      },
    );
    check(overviewRes, {
      'GET /students/:id/360 status 200': (r) => r.status === 200,
    });
  });

  sleep(1 + Math.random() * 2);
}

// 2. 20% Leaderboard + WebSocket Listener Flow
export function leaderboardWebSocketFlow() {
  group('leaderboard_and_ws', () => {
    const lbRes = http.get(
      `${BASE_URL}/api/v1/leaderboards/college?timeframe=all`,
      {
        headers: authHeaders(),
        tags: { endpoint: 'leaderboard' },
      },
    );
    nonAnalyticsApiDuration.add(lbRes.timings.duration);
    check(lbRes, { 'GET /leaderboards status 200': (r) => r.status === 200 });

    const socketUrl = `${WS_URL}/socket.io/?EIO=4&transport=websocket`;
    const res = ws.connect(socketUrl, {}, (socket) => {
      socket.on('open', () => {
        socket.send(
          `40${JSON.stringify({ token: AUTH_TOKEN, tenantId: TENANT_ID })}`,
        );
      });
      socket.on('message', () => {
        // Keep listener active during burst window
      });
      socket.setTimeout(() => {
        socket.close();
      }, 2000);
    });
    const ok = check(res, {
      'WebSocket upgrade 101': (r) => r && r.status === 101,
    });
    wsConnectionSuccess.add(ok);
  });

  sleep(1);
}

// 3. 15% Active Editor + AI Coach Flow
export function activeEditorFlow() {
  group('active_editor_and_ai', () => {
    const signalRes = http.post(
      `${BASE_URL}/api/v1/ai/signals`,
      JSON.stringify({
        eventType: 'PASTE',
        sizeBucket: 'SMALL',
        problemId: PROBLEM_ID,
        taskMode: 'PRACTICE',
        timestamp: new Date().toISOString(),
      }),
      {
        headers: authHeaders(),
        tags: { endpoint: 'ai_signals' },
      },
    );
    nonAnalyticsApiDuration.add(signalRes.timings.duration);
    check(signalRes, { 'POST /ai/signals status 201': (r) => r.status === 201 });

    const sessionRes = http.post(
      `${BASE_URL}/api/v1/ai/sessions`,
      JSON.stringify({
        problemId: PROBLEM_ID,
        taskMode: 'PRACTICE',
      }),
      {
        headers: authHeaders(),
        tags: { endpoint: 'ai_session_create' },
      },
    );
    nonAnalyticsApiDuration.add(sessionRes.timings.duration);
    check(sessionRes, { 'POST /ai/sessions 201': (r) => r.status === 201 });

    if (sessionRes.status === 201) {
      const parsed = sessionRes.json();
      if (parsed && parsed.id) {
        const msgRes = http.post(
          `${BASE_URL}/api/v1/ai/sessions/${parsed.id}/messages`,
          JSON.stringify({
            action: 'PROGRESSIVE_HINT',
            message: 'Can I get a hint for Two Sum?',
            requestedHintLevel: 2,
          }),
          {
            headers: authHeaders(),
            tags: { endpoint: 'ai_message' },
          },
        );
        aiCoachingDuration.add(msgRes.timings.duration);
        check(msgRes, {
          'POST /ai/sessions/:id/messages < 500': (r) => r.status < 500,
        });
      }
    }
  });

  sleep(1.5 + Math.random() * 1.5);
}

// 4. 5% Burst Code Submissions Flow (100+ req/burst at peak)
export function burstSubmissionFlow() {
  group('burst_submissions', () => {
    const idempotencyKey = `k6-sub-${TENANT_ID}-${__VU}-${__ITER}-${Date.now()}`;
    const payload = JSON.stringify({
      problemId: PROBLEM_ID,
      problemVersionId: PROBLEM_VERSION_ID,
      languageId: LANGUAGE_ID,
      sourceCode:
        'import sys\nprint("0 1")\n',
    });

    const submitRes = http.post(`${BASE_URL}/api/v1/submissions`, payload, {
      headers: authHeaders({ 'Idempotency-Key': idempotencyKey }),
      tags: { endpoint: 'submission_enqueue' },
    });

    submissionQueueAckDuration.add(submitRes.timings.duration);
    nonAnalyticsApiDuration.add(submitRes.timings.duration);

    check(submitRes, {
      'POST /submissions queued (201/202)': (r) =>
        r.status === 201 || r.status === 202,
      'Submission queue ack < 500ms': (r) => r.timings.duration < 500,
    });
  });

  sleep(0.5);
}

function fmtMs(metric, stat) {
  if (!metric || !metric.values || metric.values[stat] === undefined) {
    return 'N/A';
  }
  return `${metric.values[stat].toFixed(2)} ms`;
}

export function handleSummary(data) {
  const httpReqs = data.metrics.http_reqs ? data.metrics.http_reqs.values.count : 0;
  const errRate = data.metrics.http_req_failed
    ? (data.metrics.http_req_failed.values.rate * 100).toFixed(3)
    : '0.000';
  const nonAnalyticsP95 = fmtMs(data.metrics.non_analytics_api_duration, 'p(95)');
  const subAckP95 = fmtMs(data.metrics.submission_queue_ack_duration, 'p(95)');
  const aiP95 = fmtMs(data.metrics.ai_coaching_duration, 'p(95)');
  const wsOk = data.metrics.ws_connection_success
    ? `${(data.metrics.ws_connection_success.values.rate * 100).toFixed(2)}%`
    : 'N/A';

  const markdownReport = `# FUN CODE — 5,000-User Load Validation Report (SRS §21.2)

- **Target Base URL**: \`${BASE_URL}\`
- **Target Peak VUs**: ${scaledVUs(5000)} (Scale Factor: ${SCALE})
- **Total HTTP Requests**: ${httpReqs}

## Traffic Distribution
| Scenario | Weight | Peak VUs |
| --- | --- | --- |
| Dashboard & Problem Readers | 60% | ${scaledVUs(3000)} |
| Leaderboard & Socket.IO Listeners | 20% | ${scaledVUs(1000)} |
| Active Editor & AI Coach Users | 15% | ${scaledVUs(750)} |
| Burst Code Submissions | 5% | ${scaledVUs(250)} |

## Release Gate Thresholds (SRS §21.2)
| Gate Metric | Threshold | Measured |
| --- | --- | --- |
| Non-Analytics API Latency (p95) | < 300.00 ms | ${nonAnalyticsP95} |
| Submission Queue Ack Latency (p95) | < 500.00 ms | ${subAckP95} |
| HTTP Error Rate | < 1.000% | ${errRate}% |
| WebSocket Handshake Success Rate | > 99.00% | ${wsOk} |
| AI Coaching Turnaround (p95, informational) | — | ${aiP95} |
`;

  return {
    stdout: `\n${markdownReport}\n`,
    [SUMMARY_PATH]: markdownReport,
  };
}
