# FUN CODE — Backup, Restore & Incident Operations Runbook

> [!IMPORTANT]
> All commands in this runbook use **clearly labelled placeholders** (such as `<FIREBASE_PROJECT_ID>`, `<BACKUP_BUCKET>`, `<BACKUP_TIMESTAMP>`, `<ENVIRONMENT>`).
> **Never** store real credentials, service-account JSON keys, SMTP passwords, or production secrets in this repository, and **never** run destructive `import` or volume-overwrite commands against production without completing the pre-restore safeguards below.

---

## 0. Environment & Architecture Reference

| Component | Local Production Compose (`infra/deployment/docker-compose.prod.yml`) | Render Blueprint (`infra/deployment/render.yaml`) |
| --- | --- | --- |
| **API (`@fun-code/api`)** | `api` service on internal network `funcode_internal`, port `3001`, proxied by `nginx` (`infra/deployment/nginx/nginx.conf`), healthcheck `GET /api/v1/health` | `fun-code-api` (`type: web`, `healthCheckPath: /api/v1/health`) |
| **Background Worker (`@fun-code/background-worker`)** | `background-worker` service (`STORAGE_LOCAL_DIR=/app/.local-storage`, `bg_local_storage` volume) | `fun-code-background-worker` (`type: worker`, `STORAGE_ADAPTER=firebase`, `FIREBASE_STORAGE_BUCKET`) |
| **Judge Worker (`@fun-code/judge-worker`)** | `judge-worker` service on dedicated isolated judge host with `/var/run/docker.sock` and `/var/lib/funcode/judge-workspaces` | **Not deployed on Render** (requires Docker-capable VM/Compose host) |
| **Redis / BullMQ** | `redis` (`redis:7-alpine`, `--appendonly yes`, `redis_data:/data`, internal-only) | `fun-code-redis` (`type: keyvalue`, `maxmemoryPolicy: noeviction`, `ipAllowList: []`) |
| **Primary Database & Storage** | Firebase Firestore + Firebase Storage (or `STORAGE_ADAPTER=local` for local dev/volume storage) | Firebase Firestore + Firebase Storage (via `FIREBASE_PROJECT_ID` + `GOOGLE_APPLICATION_CREDENTIALS`) |

---

## 1. Firestore Backup and Restore

### 1.1 Prerequisites & Least-Privilege IAM Permissions
- Install and authenticate `gcloud` CLI with an authorized operator account (never use personal credentials on shared jump hosts).
- Required IAM roles for the operator or backup service account:
  - `roles/datastore.importExportAdmin` on `<FIREBASE_PROJECT_ID>` (allows `gcloud firestore export` and `gcloud firestore import`).
  - `roles/storage.objectAdmin` (or `objectCreator` for backup-only, `objectViewer` for restore-only) scoped strictly to the dedicated backup bucket `gs://<BACKUP_BUCKET>`.
- Ensure `<BACKUP_BUCKET>` is in the same multi-region/region as Firestore, has Uniform Bucket-Level Access enabled, versioning enabled, and retention/lifecycle rules configured according to organizational policy.

### 1.2 Step-by-Step Firestore Export (Backup)
1. Verify the active `gcloud` project before running any command:
   ```bash
   gcloud config get-value project
   gcloud config set project <FIREBASE_PROJECT_ID>
   ```
2. Export the entire Firestore database to a timestamped prefix in `<BACKUP_BUCKET>`:
   ```bash
   gcloud firestore export gs://<BACKUP_BUCKET>/firestore/<ENVIRONMENT>/<BACKUP_TIMESTAMP> \
     --project=<FIREBASE_PROJECT_ID>
   ```
3. Verify the export operation completed and produced a `.overall_export_metadata` file:
   ```bash
   gcloud firestore operations list --project=<FIREBASE_PROJECT_ID>
   gcloud storage ls gs://<BACKUP_BUCKET>/firestore/<ENVIRONMENT>/<BACKUP_TIMESTAMP>/*.overall_export_metadata
   ```

### 1.3 Selecting & Verifying a Backup Destination
- Confirm the timestamp directory matches the intended `<ENVIRONMENT>` (`staging` vs `production`) and precedes the incident window.
- Verify that the `.overall_export_metadata` file exists and is non-empty before initiating any import.

### 1.4 Firestore Restore Procedure (`gcloud firestore import`)
> [!CAUTION]
> `gcloud firestore import` **overwrites existing documents** that share the same document IDs as the export, and **does not delete** documents created after the export timestamp. Treat every import as a controlled, irreversible operation.

**Environment safeguards before importing:**
1. Pause or scale down writers (`api`, `background-worker`, `judge-worker`) or place the platform in maintenance mode so active transactions (especially `usageMetering` and `submission` state transitions) do not race with imported documents.
2. Confirm the target project ID and database ID explicitly:
   ```bash
   gcloud config get-value project
   gcloud firestore databases list --project=<TARGET_FIREBASE_PROJECT_ID>
   ```
3. Take a **pre-restore safety export** of the current target state before overwriting:
   ```bash
   gcloud firestore export gs://<BACKUP_BUCKET>/firestore/<ENVIRONMENT>/pre-restore-<INCIDENT_ID> \
     --project=<TARGET_FIREBASE_PROJECT_ID>
   ```
4. Execute the controlled import:
   ```bash
   gcloud firestore import gs://<BACKUP_BUCKET>/firestore/<ENVIRONMENT>/<BACKUP_TIMESTAMP> \
     --project=<TARGET_FIREBASE_PROJECT_ID>
   ```
   To restore only specific collections (for example, `tenants` or `certificates`), pass `--collection-ids="<COLLECTION_1>,<COLLECTION_2>"`.
5. Monitor operation completion:
   ```bash
   gcloud firestore operations list --project=<TARGET_FIREBASE_PROJECT_ID>
   ```

### 1.5 Post-Restore Verification Checks
Before re-enabling traffic, verify document counts and sample integrity across critical collections:
- **Core identity & tenant isolation:** `users`, `tenants`, `tenants/{tenantId}/memberships` (confirm `status` and `role` fields are intact).
- **Submissions & judge outputs:** `submissions` (and server-only `results` subcollections).
- **Usage metering & outbox state:** `tenantUsage`, `usageEvents`, `usageThresholdOutbox`, `usageThresholdAlerts`, `usageRollups` (verify `usageThresholdOutbox` / `usageThresholdAlerts` states so background recovery does not duplicate notifications or double-count usage).
- **Certificates, imports, analytics & operations:** `certificates`, `rosterImports`, `analyticsSnapshots`, `emailDeliveries`, `notifications`, `auditLogs`, `deadLetterJobs`.

---

## 2. Firebase Storage Backup and Restore

### 2.1 Identifying the Configured Storage Bucket
- Check runtime environment configuration:
  - `STORAGE_ADAPTER`:
    - On Render (`infra/deployment/render.yaml`), `fun-code-background-worker` uses `STORAGE_ADAPTER=firebase` with `FIREBASE_STORAGE_BUCKET` so certificate PDFs (`certificates/<tenantId>/<certificateId>.pdf`) persist durably in Firebase Storage. (`fun-code-api` remains on `STORAGE_ADAPTER=local` until a Firebase `StoragePort` adapter is implemented in `apps/api`; Render container local storage is ephemeral and Render Disks cannot be shared between `web` and `worker` services.)
    - In local/Compose deployments (`infra/deployment/docker-compose.prod.yml`), `STORAGE_ADAPTER=local` stores objects on disk under `STORAGE_LOCAL_DIR` (`/app/.local-storage` in `api_local_storage` and `bg_local_storage` volumes).
  - When Firebase Storage is active, the target bucket is configured via `FIREBASE_STORAGE_BUCKET` (e.g., `<FIREBASE_PROJECT_ID>.firebasestorage.app` or `<FIREBASE_PROJECT_ID>.appspot.com`).

### 2.2 Storage Backup & Verification
- **Firebase/GCS Bucket:** Mirror objects to a separate backup bucket with versioning enabled:
  ```bash
  gcloud storage rsync --recursive \
    gs://<SOURCE_STORAGE_BUCKET> \
    gs://<BACKUP_BUCKET>/storage/<ENVIRONMENT>/<BACKUP_TIMESTAMP>
  ```
- **Local Compose Volume (`api_local_storage` / `bg_local_storage`):** Back up the Docker volume contents as a tarball on the host during maintenance windows.
- Verify object count and total bytes match between source and backup:
  ```bash
  gcloud storage du --summarize gs://<SOURCE_STORAGE_BUCKET>
  gcloud storage du --summarize gs://<BACKUP_BUCKET>/storage/<ENVIRONMENT>/<BACKUP_TIMESTAMP>
  ```

### 2.3 Storage Restore Procedure & Metadata Considerations
- Restore objects back to `<TARGET_STORAGE_BUCKET>` using `gcloud storage rsync` (use `--delete-unmatched-destination-objects` **only** if an exact point-in-time mirror is intentionally desired):
  ```bash
  gcloud storage rsync --recursive \
    gs://<BACKUP_BUCKET>/storage/<ENVIRONMENT>/<BACKUP_TIMESTAMP> \
    gs://<TARGET_STORAGE_BUCKET>
  ```
- **Metadata considerations:** `gcloud storage rsync` / `cp` preserves standard object metadata (`Content-Type`, `Cache-Control`, custom metadata) when copying between GCS buckets, but **object ACLs and Firebase download tokens** (`firebaseStorageDownloadTokens`) should be inspected if tokens were rotated or stripped.
- **Post-restore verification:** Spot-check generated certificate PDFs (e.g. `certificates/<tenantId>/<certificateId>.pdf`) and user uploads for non-zero byte size, `application/pdf` content type, and valid PDF header (`%PDF-`), and verify certificate verification lookups match `certificates` Firestore records.

---

## 3. Redis Backup and Restore

### 3.1 Local Production Docker Compose Redis (`infra/deployment/docker-compose.prod.yml`)
- `redis` runs `redis:7-alpine` with `--appendonly yes` and persists data to named volume `redis_data:/data` on internal network `funcode_internal`.
- **On-demand RDB + AOF backup:**
  1. Trigger an asynchronous RDB snapshot:
     ```bash
     docker compose -f infra/deployment/docker-compose.prod.yml exec redis redis-cli BGSAVE
     docker compose -f infra/deployment/docker-compose.prod.yml exec redis redis-cli LASTSAVE
     ```
  2. Archive `/data` (`dump.rdb` and `appendonlydir/`) from the `redis_data` volume to secure off-host storage.
- **Restore procedure (Compose):**
  1. Stop `api`, `background-worker`, `judge-worker`, and `redis`:
     ```bash
     docker compose -f infra/deployment/docker-compose.prod.yml stop api background-worker judge-worker redis
     ```
  2. Replace `/data` inside the `redis_data` volume from the verified archive while Redis is stopped.
  3. Start `redis`, confirm `redis-cli ping` returns `PONG` and `DBSIZE` is expected, then start `api`, `background-worker`, and `judge-worker`.

### 3.2 Render-Managed Redis (`fun-code-redis` in `infra/deployment/render.yaml`)
- `fun-code-redis` uses Render's managed `keyvalue` service with `maxmemoryPolicy: noeviction` and `ipAllowList: []` (private internal access only).
- **Capabilities & precautions:** Render Key Value backup/snapshot availability and retention depend on the exact Render service plan and current Render platform capabilities—**do not assume** automated snapshots or a specific retention period without verifying in the Render Dashboard for the active service.
- Because `fun-code-redis` is configured with `ipAllowList: []`, external `redis-cli` connections from developer workstations are blocked; inspect or recover via Render's internal network / dashboard tools only.

### 3.3 BullMQ Queue Recovery Considerations
FUN CODE uses BullMQ across Redis for:
- Judge queues: `judge-run`, `judge-submit` (and legacy/shared queue definitions)
- Background queues: `certificates-pdf`, `roster-imports`, `analytics-aggregates`, `usage-metering`, `email-notifications`

After any Redis outage or restore:
1. Expect transient loss of in-flight volatile rate-limit/idempotency keys if Redis restarted without AOF/RDB persistence.
2. Verify `usageThresholdOutbox` and `usageThresholdAlerts` in Firestore: the background worker's scheduled recovery relay (`BG_RECOVERY_INTERVAL_MS`) reconciles `PENDING` / expired-lease outbox and alert records without re-incrementing `tenantUsage` counters.
3. Check BullMQ waiting/active/delayed/failed counts and inspect Firestore `deadLetterJobs` for any terminal job failures during the outage.

---

## 4. Verification Drills

> [!NOTE]
> Verification drills **must always** target an isolated staging/sandbox project or disposable local Compose environment—never run destructive restore drills against live production.

1. **Firestore Backup & Restore Drill (Non-Production):**
   - Run `gcloud firestore export` from `<STAGING_FIREBASE_PROJECT_ID>` to `gs://<BACKUP_BUCKET>/drills/<DATE>`.
   - Import into a separate disposable `<DRILL_FIREBASE_PROJECT_ID>` and verify `users`, `tenants`, `memberships`, `submissions`, `tenantUsage`, and `certificates` counts match.
2. **Storage Object Recovery Drill:**
   - Copy a sample certificate PDF from `gs://<BACKUP_BUCKET>/storage/staging/<BACKUP_TIMESTAMP>` into a scratch bucket/prefix and verify `Content-Type: application/pdf` and readable bytes.
3. **Redis & Queue Health Drill (Local/Staging Compose):**
   - Enqueue a test job, run `BGSAVE`, restart the `redis` container, confirm `redis-cli ping` succeeds, and verify persisted keys remain intact.
4. **Post-Recovery Service Health Drill:**
   - **API:** `GET /api/v1/health` (via `http://127.0.0.1:3001/api/v1/health` internally or `https://<API_DOMAIN>/api/v1/health` through Nginx) returns HTTP `200` with `"status": "ok"` (`"firestore": "up"`, `"redis": "up"`).
   - **Nginx:** `GET /nginx-health` returns `200 ok`.
   - **Background Worker & Judge Worker:** Confirm container logs show successful Redis connection, active queue workers, and zero crash loops.

---

## 5. Incident Severity and Response

> [!NOTE]
> The response and resolution targets below are **proposed operational targets** for internal runbook planning and do not represent contractual SLAs.

| Severity | Definition & Example Scenarios | Proposed Initial Response Target | Escalation Path | Communication Expectations | Recovery & Closure Criteria |
| --- | --- | --- | --- | --- | --- |
| **P0 — Critical** | Platform-wide outage, confirmed data loss/corruption, or active security/credential compromise (e.g., API/Nginx down for all tenants, Firestore unreachable, judge sandbox escape, leaked service-account key). | **15 minutes** acknowledgement; continuous war-room response until mitigated. | On-call Engineer → Incident Commander & Security Lead → Platform Owner. | Internal update every **30 minutes**; external status notice to tenant admins once confirmed. | Service health restored (`/api/v1/health` = `ok`), compromised credentials rotated, data integrity verified, post-incident review scheduled within 48h. |
| **P1 — High** | Major service or core capability unavailable with no workaround (e.g., `judge-worker` stopped across all submissions, authentication broken, `background-worker` stalled on all queues). | **30 minutes** acknowledgement. | On-call Engineer → Service/Infra Lead. | Internal update every **1 hour**; affected tenant coordinators notified if prolonged > 1h. | Affected service healthy, queued backlog draining normally, no ongoing error spike. |
| **P2 — Medium** | Partial degradation with an available workaround (e.g., elevated judge queue latency, delayed email notifications or certificate PDFs, single non-critical endpoint errors). | **4 business hours** acknowledgement. | On-call Engineer → Component Owner during business hours. | Update in engineering incident channel every **4 hours** until resolved. | Metrics/latency returned to baseline and backlog cleared. |
| **P3 — Low** | Minor defect, cosmetic UI issue, or non-urgent maintenance (e.g., non-blocking log warning, minor styling defect, scheduled dependency update). | **1 business day** acknowledgement. | Logged as tracked issue for next sprint/triage. | Standard issue-tracker updates. | Fix merged, verified in staging, and deployed in normal release window. |

---

## 6. Rollback and Escalation

### 6.1 Application & Infrastructure Rollback
- **Render (`fun-code-api`, `fun-code-background-worker`):**
  - Use the Render Dashboard **Deploys → Rollback to previous deploy** for the affected service, verify `/api/v1/health` returns `200`, and monitor worker logs.
- **Docker Compose (`infra/deployment/docker-compose.prod.yml`):**
  - Check out the last known-good Git tag/commit on the deployment host and run:
    ```bash
    docker compose -f infra/deployment/docker-compose.prod.yml --env-file <ENV_FILE> up -d --build
    ```
  - Verify `nginx`, `api`, `background-worker`, and `judge-worker` health checks before restoring public traffic.
- **Frontend (Vercel / Netlify):**
  - Promote the previous immutable deployment in Vercel/Netlify if a frontend release introduces a regression.

### 6.2 Database, Storage & Queue Precautions During Rollback
- Code rollbacks **do not** automatically revert Firestore documents or Storage objects. Confirm backward compatibility with existing Firestore schemas (`packages/contracts` / `packages/validation`) before rolling back API/workers.
- Never run `gcloud firestore import` as part of a routine code rollback; only restore Firestore when data corruption/loss is confirmed.
- After Redis or worker rollback, inspect `deadLetterJobs` in Firestore and verify `usageThresholdOutbox` recovery completes without duplicating alerts.

### 6.3 External Provider Escalation
Escalate to external providers when health checks and provider status pages indicate an upstream outage beyond FUN CODE's control:
- **Google Cloud / Firebase:** Persistent `UNAVAILABLE` / IAM / Firestore export-import failures or GCS outages across regions.
- **Render:** Managed Key Value (`fun-code-redis`) unavailability, control-plane deploy failures, or platform-wide networking incidents.
- **Hostinger VPS / Cloudflare:** Host VM/network outage, Origin CA TLS handshake failures, or edge WAF/routing disruption.

### 6.4 Post-Incident Review
For every **P0** and **P1** incident, complete a blameless Post-Incident Review (PIR) documenting timeline, root cause, detection gap, remediation items, and any updates required to this runbook.

---

## 7. Security, Retention & Periodic Testing

- **Zero Secrets in Repo:** Never commit `.env` files, `firebase-service-account.json`, SMTP passwords, or TLS private keys (`origin.key`). Inject all secrets at runtime via Render Secret Files/`sync: false` env vars or untracked host secret files with `chmod 600` / `:ro` mounts.
- **Least-Privilege IAM:** Separate backup-writer service accounts (`storage.objectCreator` + `datastore.importExportAdmin`) from restore/delete privileges where possible, and require MFA + audit logging for production restore operations.
- **Encrypted Backup Storage:** Rely on GCS default encryption (or CMEK if mandated), restrict bucket access to backup admins, and enable Object Versioning on `<BACKUP_BUCKET>`.
- **Recommended Retention & Drill Cadence:**
  - **Firestore & Storage backups:** Daily automated exports retained for at least 30 days (with weekly/monthly retention per compliance needs).
  - **Restore drills:** Execute a non-destructive staging restore drill (Section 4) **at least quarterly** and after any major schema or infrastructure change.
