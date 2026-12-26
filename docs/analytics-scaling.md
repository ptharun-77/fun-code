# Stage 3 Analytics Scaling & Safeguards Notes

## 1. Platform Global Overview (`platformAnalytics/overview`) Single-Document Bottleneck
- **Current Design (Pilot-Acceptable)**:
  - `processGrowthOrSubmissionEvent` in `apps/background-worker/src/jobs/analytics.job.ts` updates `platformAnalytics/overview` inside the same Firestore transaction (`db.runTransaction`) that records `analyticsProcessedEvents/{sha256(tenantId:idempotencyKey)}`.
  - Transactional idempotency ensures duplicate or retried BullMQ deliveries cannot double-increment `globalKpis.totalSubmissionsProcessed`, `systemHealth.totalEventsProcessed`, or per-tenant summaries.
- **Bottleneck**:
  - Firestore enforces contention/rate limits on single documents (~1–5 sustained writes/sec across the entire platform). Updating `platformAnalytics/overview` inline on every growth event serializes transactions across all tenants.
- **Follow-Up Task (Before Large-Scale Multi-Tenant Rollout)**:
  1. Remove `platformAnalytics/overview` from the per-submission transaction in `analytics.job.ts`.
  2. Emit counter deltas into distributed sharded counter documents (`platformAnalytics/shards/{0..N}`) or aggregate strictly via a periodic scheduled worker (`@Queue` / cron every 1–5 minutes) scanning `tenants/*/analyticsSnapshots/overview`.

## 2. Bounded Skill Snapshot History & Limitations
- Inline `solvedProblemIds` and `attemptedProblemIds` on `users/{uid}/skillSnapshots/{skillId}` are capped at `MAX_RECENT_PROBLEM_HISTORY = 50` entries to remain well under Firestore's 1 MiB document limit.
- Permanent `(skillId, problemId)` deduplication markers live in `users/{uid}/skillProblemHistory/{sha256(skillId:problemId)}` (and per-student solve state in `tenants/{tenantId}/studentSnapshots/{uid}/problemHistory/{sha256(problemId)}`), adding one transactional read and write per skill per event and requiring subcollection queries when a full lifetime problem list is needed.

## 3. CSV Export Formula Neutralization & Limitations
- `escapeCsvCell` in `apps/api/src/modules/analytics/analytics.service.ts` neutralizes any non-numeric cell starting with `=`, `+`, `-`, or `@` (even after Unicode whitespace or C0/DEL control characters) by prepending `'` prior to RFC-4180 CSV quoting.
- **Limitation**: Plain-text or programmatic CSV parsers will observe the leading `'` on neutralized cells; migrating to typed XLSX cells (`t="s"`) is recommended if downstream tools require un-prefixed raw formula-like labels.
