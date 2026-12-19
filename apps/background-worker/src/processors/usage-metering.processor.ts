import {
  AccountStatus,
  type EmailNotificationJobPayload,
  Role,
  type UsageMeteringJobPayload,
  type UsageMeteringResourceType,
  type UsageMeteringThresholdPercent,
} from '@fun-code/contracts';
import { usageMeteringJobSchema } from '@fun-code/validation';
import * as admin from 'firebase-admin';
import { createHash, randomUUID } from 'node:crypto';
import { normalizeIsoDate } from './analytics-aggregates.processor.js';

export type UsageAlertState = 'PENDING' | 'PROCESSING' | 'COMPLETED';

export class AlertLeaseLostError extends Error {
  constructor(alertId: string, leaseOwner: string) {
    super(
      `Usage threshold alert "${alertId}" lost PROCESSING lease for owner "${leaseOwner}"`,
    );
    this.name = 'AlertLeaseLostError';
  }
}

export interface UsageMeteringProcessResult {
  operation: 'threshold-alert' | 'rollup-snapshot';
  tenantId: string;
  periodKey: string;
  deduplicated: boolean;
  notificationsCreated: number;
  emailQueued: boolean;
  outboxRelayedCount: number;
}

const DEFAULT_ALERT_LEASE_MS = 60_000;
const DEFAULT_OUTBOX_RELAY_LEASE_MS = 30_000;
const DEFAULT_STALE_DISPATCHED_GRACE_MS = 60_000;

export function buildUsageAlertId(
  tenantId: string,
  periodKey: string,
  resourceType: UsageMeteringResourceType,
  thresholdPercent: UsageMeteringThresholdPercent,
): string {
  return createHash('sha256')
    .update(`${tenantId}:${periodKey}:${resourceType}:${thresholdPercent}`)
    .digest('hex');
}

export function buildUsageAlertJobId(
  outboxId: string,
  attemptEpoch = 1,
): string {
  const input =
    attemptEpoch <= 1 ? outboxId : `${outboxId}:recovery:${attemptEpoch}`;
  const digest = createHash('sha256').update(input).digest('hex');
  return `usage-alert-${digest}`;
}

async function releaseAlertLeaseIfOwned(
  db: admin.firestore.Firestore,
  alertRef: admin.firestore.DocumentReference,
  leaseOwner: string,
  error: unknown,
): Promise<void> {
  const serverTs = admin.firestore.FieldValue.serverTimestamp();
  const errorMessage =
    error instanceof Error
      ? error.message.slice(0, 500)
      : 'Alert dispatch failed';

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(alertRef);
    if (!snap.exists) {
      return;
    }

    const data: Record<string, unknown> = snap.data() ?? {};
    if (
      data['status'] !== 'PROCESSING' ||
      data['leaseOwner'] !== leaseOwner
    ) {
      return;
    }

    tx.set(
      alertRef,
      {
        status: 'PENDING' satisfies UsageAlertState,
        leaseOwner: null,
        leaseExpiresAtMs: 0,
        lastError: errorMessage,
        updatedAt: serverTs,
      },
      { merge: true },
    );
  });
}

async function handleThresholdAlert(
  payload: UsageMeteringJobPayload & {
    resourceType: UsageMeteringResourceType;
    thresholdPercent: UsageMeteringThresholdPercent;
    currentValue: number;
    limitValue: number;
  },
  deps: {
    db: admin.firestore.Firestore;
    enqueueEmail?: (email: EmailNotificationJobPayload) => Promise<void>;
    leaseDurationMs?: number;
  },
): Promise<{
  deduplicated: boolean;
  notificationsCreated: number;
  emailQueued: boolean;
}> {
  const alertId = buildUsageAlertId(
    payload.tenantId,
    payload.periodKey,
    payload.resourceType,
    payload.thresholdPercent,
  );
  const alertRef = deps.db.collection('usageThresholdAlerts').doc(alertId);
  const tenantRef = deps.db.collection('tenants').doc(payload.tenantId);
  const outboxRef = deps.db.collection('usageThresholdOutbox').doc(alertId);
  const serverTs = admin.firestore.FieldValue.serverTimestamp();
  const leaseOwner = randomUUID();
  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_ALERT_LEASE_MS;
  const acquireNowMs = Date.now();

  const leaseResult = await deps.db.runTransaction(async (tx) => {
    const [alertSnap, tenantSnap] = await Promise.all([
      tx.get(alertRef),
      tx.get(tenantRef),
    ]);

    const existingData: Record<string, unknown> = alertSnap.data() ?? {};
    const status = existingData['status'];
    if (alertSnap.exists && status === 'COMPLETED') {
      return { action: 'skip_completed' as const, tenantName: payload.tenantId };
    }

    const leaseExpiresAtMs = Number(existingData['leaseExpiresAtMs'] ?? 0);
    if (
      alertSnap.exists &&
      status === 'PROCESSING' &&
      leaseExpiresAtMs > acquireNowMs
    ) {
      throw new Error(
        `Usage threshold alert "${alertId}" is currently PROCESSING under an active lease`,
      );
    }

    const tenantData: Record<string, unknown> = tenantSnap.data() ?? {};
    const tenantName =
      typeof tenantData['name'] === 'string' && tenantData['name']
        ? tenantData['name']
        : payload.tenantId;

    const createdAtValue: unknown = alertSnap.exists
      ? (existingData['createdAt'] ?? serverTs)
      : serverTs;

    tx.set(
      alertRef,
      {
        id: alertId,
        tenantId: payload.tenantId,
        periodKey: payload.periodKey,
        resourceType: payload.resourceType,
        thresholdPercent: payload.thresholdPercent,
        currentValue: payload.currentValue,
        limitValue: payload.limitValue,
        idempotencyKey: payload.idempotencyKey,
        status: 'PROCESSING' satisfies UsageAlertState,
        leaseOwner,
        leaseExpiresAtMs: acquireNowMs + leaseDurationMs,
        attempts: Number(existingData['attempts'] ?? 0) + 1,
        createdAt: createdAtValue,
        updatedAt: serverTs,
      },
      { merge: true },
    );

    return { action: 'acquired' as const, tenantName };
  });

  if (leaseResult.action === 'skip_completed') {
    return {
      deduplicated: true,
      notificationsCreated: 0,
      emailQueued: false,
    };
  }

  let notificationsCreated = 0;
  let emailQueued = false;

  try {
    // Notify tenant COLLEGE_ADMINs and PLATFORM_ADMINs without altering tenantUsage counters
    const [adminMemberships, platformAdmins] = await Promise.all([
      tenantRef
        .collection('memberships')
        .where('status', '==', AccountStatus.ACTIVE)
        .where('role', '==', Role.COLLEGE_ADMIN)
        .get(),
      deps.db
        .collection('users')
        .where('globalRole', '==', Role.PLATFORM_ADMIN)
        .where('status', '==', AccountStatus.ACTIVE)
        .get(),
    ]);

    const recipientIds = new Set<string>();
    for (const docSnap of adminMemberships.docs) {
      const data: Record<string, unknown> = docSnap.data();
      const uid =
        typeof data['userId'] === 'string' && data['userId']
          ? data['userId']
          : docSnap.id;
      recipientIds.add(uid);
    }
    for (const docSnap of platformAdmins.docs) {
      recipientIds.add(docSnap.id);
    }

    const recipientEmails = new Set<string>();
    const title = `Usage threshold ${payload.thresholdPercent}% reached (${payload.resourceType})`;
    const message = `Tenant "${leaseResult.tenantName}" reached ${payload.currentValue}/${payload.limitValue} (${payload.thresholdPercent}%) of ${payload.resourceType} for ${payload.periodKey}.`;

    for (const uid of recipientIds) {
      const userSnap = await deps.db.collection('users').doc(uid).get();
      const userData: Record<string, unknown> = userSnap.data() ?? {};
      const userEmail: unknown = userData['email'];
      if (typeof userEmail === 'string' && userEmail.includes('@')) {
        recipientEmails.add(userEmail.toLowerCase());
      }

      const notifId = createHash('sha256')
        .update(`${alertId}:${uid}`)
        .digest('hex');
      const notifRef = deps.db.collection('notifications').doc(notifId);

      // Create-only notification persistence so retries do not duplicate or reset read state
      const created = await deps.db.runTransaction(async (tx) => {
        const snap = await tx.get(notifRef);
        if (snap.exists) {
          return false;
        }
        tx.set(notifRef, {
          id: notifId,
          tenantId: payload.tenantId,
          userId: uid,
          title,
          message,
          read: false,
          alertId,
          createdAt: serverTs,
          updatedAt: serverTs,
        });
        return true;
      });
      if (created) {
        notificationsCreated += 1;
      }
    }

    if (recipientEmails.size > 0 && deps.enqueueEmail) {
      await deps.enqueueEmail({
        tenantId: payload.tenantId,
        to: Array.from(recipientEmails),
        subject: `[FUN CODE] ${title}`,
        text: message,
        templateKey: 'usage-threshold-alert',
        correlationId: payload.correlationId,
        idempotencyKey: `usage-alert-email-${alertId}`,
      });
      emailQueued = true;
    }

    // Verify ownership of PROCESSING lease before committing COMPLETED
    const completionStatus = await deps.db.runTransaction(async (tx) => {
      const snap = await tx.get(alertRef);
      if (!snap.exists) {
        return 'lost' as const;
      }

      const data: Record<string, unknown> = snap.data() ?? {};
      if (
        data['status'] !== 'PROCESSING' ||
        data['leaseOwner'] !== leaseOwner
      ) {
        return 'lost' as const;
      }

      tx.set(
        alertRef,
        {
          status: 'COMPLETED' satisfies UsageAlertState,
          leaseOwner: null,
          leaseExpiresAtMs: 0,
          completedAt: new Date().toISOString(),
          updatedAt: serverTs,
        },
        { merge: true },
      );

      return 'completed' as const;
    });

    if (completionStatus === 'lost') {
      throw new AlertLeaseLostError(alertId, leaseOwner);
    }

    await deps.db.runTransaction(async (tx) => {
      const outboxSnap = await tx.get(outboxRef);
      const outboxData: Record<string, unknown> = outboxSnap.data() ?? {};
      if (outboxSnap.exists && outboxData['status'] === 'COMPLETED') {
        return;
      }
      tx.set(
        outboxRef,
        {
          id: alertId,
          tenantId: payload.tenantId,
          status: 'COMPLETED',
          relayLeaseOwner: null,
          relayLeaseExpiresAtMs: 0,
          completedAt: serverTs,
          updatedAt: serverTs,
        },
        { merge: true },
      );
    });

    return {
      deduplicated: false,
      notificationsCreated,
      emailQueued,
    };
  } catch (error: unknown) {
    // Only reset to PENDING if this worker still owns the PROCESSING lease
    await releaseAlertLeaseIfOwned(deps.db, alertRef, leaseOwner, error).catch(
      () => undefined,
    );
    throw error;
  }
}

export async function relayPendingUsageOutbox(deps: {
  db: admin.firestore.Firestore;
  enqueueUsageAlert: (
    payload: UsageMeteringJobPayload,
    outboxId: string,
    attemptEpoch: number,
  ) => Promise<void>;
  limit?: number;
  maxBatches?: number;
  staleDispatchedGraceMs?: number;
  relayLeaseMs?: number;
}): Promise<number> {
  const batchSize = Math.max(1, deps.limit ?? 50);
  const maxBatches = Math.max(1, deps.maxBatches ?? 20);
  const staleDispatchedGraceMs =
    deps.staleDispatchedGraceMs ?? DEFAULT_STALE_DISPATCHED_GRACE_MS;
  const relayLeaseMs = deps.relayLeaseMs ?? DEFAULT_OUTBOX_RELAY_LEASE_MS;
  const nowMs = Date.now();
  const serverTs = admin.firestore.FieldValue.serverTimestamp();

  const collectPaginatedIds = async (
    collectionName: 'usageThresholdOutbox' | 'usageThresholdAlerts',
    statusValue: string,
    isEligible: (data: Record<string, unknown>) => boolean,
  ): Promise<string[]> => {
    const ids: string[] = [];
    let cursorDoc: admin.firestore.QueryDocumentSnapshot | undefined;

    for (let batch = 0; batch < maxBatches; batch += 1) {
      let query: admin.firestore.Query = deps.db
        .collection(collectionName)
        .where('status', '==', statusValue);

      if (typeof query.orderBy === 'function') {
        query = query.orderBy(admin.firestore.FieldPath.documentId());
      }
      if (cursorDoc && typeof query.startAfter === 'function') {
        query = query.startAfter(cursorDoc);
      }

      const snap = await query.limit(batchSize).get();
      if (snap.docs.length === 0) {
        break;
      }

      for (const docSnap of snap.docs) {
        const data: Record<string, unknown> = docSnap.data();
        if (isEligible(data)) {
          ids.push(docSnap.id);
        }
      }

      if (snap.docs.length < batchSize) {
        break;
      }

      const nextCursor = snap.docs[snap.docs.length - 1];
      if (!nextCursor || typeof query.startAfter !== 'function') {
        break;
      }
      cursorDoc = nextCursor;
    }

    return ids;
  };

  const [
    pendingOutboxIds,
    expiredRelayingIds,
    dispatchedCandidateIds,
    pendingAlertIds,
    expiredProcessingAlertIds,
  ] = await Promise.all([
    collectPaginatedIds('usageThresholdOutbox', 'PENDING', () => true),
    collectPaginatedIds(
      'usageThresholdOutbox',
      'RELAYING',
      (data) => Number(data['relayLeaseExpiresAtMs'] ?? 0) <= nowMs,
    ),
    collectPaginatedIds(
      'usageThresholdOutbox',
      'DISPATCHED',
      (data) => {
        const dispatchedAtMs = Number(data['dispatchedAtMs'] ?? 0);
        // Include stale DISPATCHED or records lacking dispatchedAtMs (checked against alert status in tx)
        return (
          dispatchedAtMs <= 0 ||
          nowMs - dispatchedAtMs >= staleDispatchedGraceMs
        );
      },
    ),
    collectPaginatedIds('usageThresholdAlerts', 'PENDING', () => true),
    collectPaginatedIds(
      'usageThresholdAlerts',
      'PROCESSING',
      (data) => Number(data['leaseExpiresAtMs'] ?? 0) <= nowMs,
    ),
  ]);

  const seenOutboxIds = new Set<string>();
  const candidateOutboxIds: string[] = [];

  for (const id of [
    ...pendingOutboxIds,
    ...expiredRelayingIds,
    ...dispatchedCandidateIds,
    ...pendingAlertIds,
    ...expiredProcessingAlertIds,
  ]) {
    if (!seenOutboxIds.has(id)) {
      seenOutboxIds.add(id);
      candidateOutboxIds.push(id);
    }
  }

  let relayedCount = 0;

  for (const outboxId of candidateOutboxIds) {
    const outboxRef = deps.db.collection('usageThresholdOutbox').doc(outboxId);
    const alertRef = deps.db.collection('usageThresholdAlerts').doc(outboxId);
    const relayLeaseOwner = randomUUID();

    const claimed = await deps.db.runTransaction(async (tx) => {
      const [outboxSnap, alertSnap] = await Promise.all([
        tx.get(outboxRef),
        tx.get(alertRef),
      ]);

      const alertData: Record<string, unknown> = alertSnap.data() ?? {};
      const alertStatus = alertSnap.exists ? alertData['status'] : undefined;

      // Never re-relay an already-completed alert; heal outbox if needed
      if (alertStatus === 'COMPLETED') {
        const outboxData: Record<string, unknown> = outboxSnap.data() ?? {};
        if (outboxSnap.exists && outboxData['status'] !== 'COMPLETED') {
          tx.set(
            outboxRef,
            {
              status: 'COMPLETED',
              relayLeaseOwner: null,
              relayLeaseExpiresAtMs: 0,
              completedAt: serverTs,
              updatedAt: serverTs,
            },
            { merge: true },
          );
        }
        return null;
      }

      // Skip if a worker currently holds an active alert PROCESSING lease
      if (
        alertStatus === 'PROCESSING' &&
        Number(alertData['leaseExpiresAtMs'] ?? 0) > Date.now()
      ) {
        return null;
      }

      if (outboxSnap.exists) {
        const data: Record<string, unknown> = outboxSnap.data() ?? {};
        const status = data['status'];
        const txNowMs = Date.now();

        if (status === 'COMPLETED') {
          return null;
        }
        if (
          status === 'RELAYING' &&
          Number(data['relayLeaseExpiresAtMs'] ?? 0) > txNowMs
        ) {
          return null;
        }
        if (status === 'DISPATCHED') {
          const alertNeedsImmediateRecovery =
            alertStatus === 'PENDING' ||
            (alertStatus === 'PROCESSING' &&
              Number(alertData['leaseExpiresAtMs'] ?? 0) <= txNowMs);
          const dispatchedAtMs = Number(data['dispatchedAtMs'] ?? 0);
          const dispatchedIsStale =
            dispatchedAtMs <= 0 || txNowMs - dispatchedAtMs >= staleDispatchedGraceMs;

          if (!alertNeedsImmediateRecovery && !dispatchedIsStale) {
            return null;
          }
        }

        const resourceType = data['resourceType'] as
          | UsageMeteringResourceType
          | undefined;
        const thresholdPercent = Number(data['thresholdPercent']);
        if (
          typeof data['tenantId'] !== 'string' ||
          typeof data['periodKey'] !== 'string' ||
          !resourceType ||
          (thresholdPercent !== 70 &&
            thresholdPercent !== 85 &&
            thresholdPercent !== 100)
        ) {
          return null;
        }

        const attemptEpoch = Number(data['attempts'] ?? 0) + 1;
        tx.set(
          outboxRef,
          {
            status: 'RELAYING',
            relayLeaseOwner,
            relayLeaseExpiresAtMs: txNowMs + relayLeaseMs,
            attempts: attemptEpoch,
            updatedAt: serverTs,
          },
          { merge: true },
        );

        const payload: UsageMeteringJobPayload = {
          operation: 'threshold-alert',
          tenantId: data['tenantId'],
          periodKey: data['periodKey'],
          resourceType,
          thresholdPercent,
          currentValue: Number(data['currentValue'] ?? 0),
          limitValue: Number(data['limitValue'] ?? 0),
          correlationId:
            typeof data['correlationId'] === 'string' && data['correlationId']
              ? data['correlationId']
              : outboxId,
          idempotencyKey:
            typeof data['idempotencyKey'] === 'string' && data['idempotencyKey']
              ? data['idempotencyKey']
              : `usage-threshold-${outboxId}`,
        };

        return { payload, attemptEpoch };
      }

      // Outbox document missing, but alert exists in PENDING or expired PROCESSING
      const txNowMs = Date.now();
      const alertIsRecoverable =
        alertStatus === 'PENDING' ||
        (alertStatus === 'PROCESSING' &&
          Number(alertData['leaseExpiresAtMs'] ?? 0) <= txNowMs);

      if (!alertSnap.exists || !alertIsRecoverable) {
        return null;
      }

      const resourceType = alertData['resourceType'] as
        | UsageMeteringResourceType
        | undefined;
      const thresholdPercent = Number(alertData['thresholdPercent']);
      if (
        typeof alertData['tenantId'] !== 'string' ||
        typeof alertData['periodKey'] !== 'string' ||
        !resourceType ||
        (thresholdPercent !== 70 &&
          thresholdPercent !== 85 &&
          thresholdPercent !== 100)
      ) {
        return null;
      }

      const attemptEpoch = Number(alertData['attempts'] ?? 0) + 1;
      const idempotencyKey =
        typeof alertData['idempotencyKey'] === 'string' &&
        alertData['idempotencyKey']
          ? alertData['idempotencyKey']
          : `usage-threshold-${outboxId}`;

      tx.set(outboxRef, {
        id: outboxId,
        tenantId: alertData['tenantId'],
        periodKey: alertData['periodKey'],
        resourceType,
        thresholdPercent,
        currentValue: Number(alertData['currentValue'] ?? 0),
        limitValue: Number(alertData['limitValue'] ?? 0),
        correlationId: outboxId,
        idempotencyKey,
        status: 'RELAYING',
        relayLeaseOwner,
        relayLeaseExpiresAtMs: txNowMs + relayLeaseMs,
        attempts: attemptEpoch,
        createdAt: serverTs,
        updatedAt: serverTs,
      });

      return {
        payload: {
          operation: 'threshold-alert',
          tenantId: alertData['tenantId'],
          periodKey: alertData['periodKey'],
          resourceType,
          thresholdPercent,
          currentValue: Number(alertData['currentValue'] ?? 0),
          limitValue: Number(alertData['limitValue'] ?? 0),
          correlationId: outboxId,
          idempotencyKey,
        } satisfies UsageMeteringJobPayload,
        attemptEpoch,
      };
    });

    if (!claimed) {
      continue;
    }

    // Enqueue strictly OUTSIDE the Firestore transaction
    try {
      await deps.enqueueUsageAlert(
        claimed.payload,
        outboxId,
        claimed.attemptEpoch,
      );

      await deps.db.runTransaction(async (tx) => {
        const snap = await tx.get(outboxRef);
        if (!snap.exists) {
          return;
        }
        const data: Record<string, unknown> = snap.data() ?? {};
        // Never overwrite COMPLETED with DISPATCHED, and verify leaseOwner
        if (data['status'] === 'COMPLETED') {
          return;
        }
        if (
          data['status'] !== 'RELAYING' ||
          data['relayLeaseOwner'] !== relayLeaseOwner
        ) {
          return;
        }
        tx.set(
          outboxRef,
          {
            status: 'DISPATCHED',
            relayLeaseOwner: null,
            relayLeaseExpiresAtMs: 0,
            dispatchedAt: serverTs,
            dispatchedAtMs: Date.now(),
            updatedAt: serverTs,
          },
          { merge: true },
        );
      });
      relayedCount += 1;
    } catch (error: unknown) {
      await deps.db
        .runTransaction(async (tx) => {
          const snap = await tx.get(outboxRef);
          if (!snap.exists) {
            return;
          }
          const data: Record<string, unknown> = snap.data() ?? {};
          if (data['status'] === 'COMPLETED') {
            return;
          }
          if (
            data['status'] !== 'RELAYING' ||
            data['relayLeaseOwner'] !== relayLeaseOwner
          ) {
            return;
          }
          tx.set(
            outboxRef,
            {
              status: 'PENDING',
              relayLeaseOwner: null,
              relayLeaseExpiresAtMs: 0,
              lastError:
                error instanceof Error
                  ? error.message.slice(0, 500)
                  : 'Relay failed',
              updatedAt: serverTs,
            },
            { merge: true },
          );
        })
        .catch(() => undefined);
    }
  }

  return relayedCount;
}

/**
 * Processes `usage-metering` jobs safely.
 * CRITICAL: Never increments `tenantUsage` counters; T3 UsageMeteringService is the sole counter writer.
 */
export async function processUsageMeteringJob(
  rawPayload: unknown,
  deps: {
    db: admin.firestore.Firestore;
    enqueueEmail?: (email: EmailNotificationJobPayload) => Promise<void>;
    leaseDurationMs?: number;
  },
): Promise<UsageMeteringProcessResult> {
  const payload = usageMeteringJobSchema.parse(rawPayload);

  if (payload.operation === 'threshold-alert') {
    if (
      payload.resourceType === undefined ||
      payload.thresholdPercent === undefined ||
      payload.currentValue === undefined ||
      payload.limitValue === undefined
    ) {
      throw new Error(
        'threshold-alert job missing required threshold metadata',
      );
    }

    const res = await handleThresholdAlert(
      {
        ...payload,
        resourceType: payload.resourceType,
        thresholdPercent: payload.thresholdPercent,
        currentValue: payload.currentValue,
        limitValue: payload.limitValue,
      },
      deps,
    );

    return {
      operation: 'threshold-alert',
      tenantId: payload.tenantId,
      periodKey: payload.periodKey,
      deduplicated: res.deduplicated,
      notificationsCreated: res.notificationsCreated,
      emailQueued: res.emailQueued,
      outboxRelayedCount: 0,
    };
  }

  // `rollup-snapshot`: read-only calculation on usageEvents & tenantUsage -> overwrite usageRollups
  const usageDocId = `${payload.tenantId}_${payload.periodKey}`;
  const [usageSnap, eventsSnap, pendingOutboxSnap] = await Promise.all([
    deps.db.collection('tenantUsage').doc(usageDocId).get(),
    deps.db
      .collection('usageEvents')
      .where('tenantId', '==', payload.tenantId)
      .get(),
    deps.db
      .collection('usageThresholdOutbox')
      .where('tenantId', '==', payload.tenantId)
      .where('status', '==', 'PENDING')
      .get(),
  ]);

  const totalsByResource: Record<string, number> = {};
  let eventCount = 0;

  for (const docSnap of eventsSnap.docs) {
    const data: Record<string, unknown> = docSnap.data();
    const occurredAt = normalizeIsoDate(data['occurredAt']);
    if (!occurredAt || !occurredAt.startsWith(payload.periodKey)) {
      continue;
    }

    const usageType =
      typeof data['usageType'] === 'string' ? data['usageType'] : 'unknown';
    const quantity = Number(data['quantity'] ?? 0);
    totalsByResource[usageType] =
      (totalsByResource[usageType] ?? 0) +
      (Number.isFinite(quantity) ? quantity : 0);
    eventCount += 1;
  }

  const serverTs = admin.firestore.FieldValue.serverTimestamp();
  const usageData: Record<string, unknown> = usageSnap.data() ?? {};

  await deps.db.collection('usageRollups').doc(usageDocId).set({
    id: usageDocId,
    tenantId: payload.tenantId,
    periodKey: payload.periodKey,
    eventCount,
    totalsByResource,
    snapshotCounters: {
      submissionsCount: Number(usageData['submissionsCount'] ?? 0),
      aiRequestsCount: Number(usageData['aiRequestsCount'] ?? 0),
      storageBytesUsed: Number(usageData['storageBytesUsed'] ?? 0),
      activeUsersCount: Number(usageData['activeUsersCount'] ?? 0),
      computeSecondsUsed: Number(usageData['computeSecondsUsed'] ?? 0),
    },
    idempotencyKey: payload.idempotencyKey,
    computedAt: new Date().toISOString(),
    updatedAt: serverTs,
  });

  // Relay any orphaned PENDING threshold outbox alerts for this tenant/period
  let notificationsCreated = 0;
  let emailQueued = false;
  let outboxRelayedCount = 0;

  for (const outboxDoc of pendingOutboxSnap.docs) {
    const oData: Record<string, unknown> = outboxDoc.data();
    if (oData['periodKey'] !== payload.periodKey) {
      continue;
    }
    const resourceType = oData['resourceType'] as
      | UsageMeteringResourceType
      | undefined;
    const thresholdPercent = Number(oData['thresholdPercent']);
    if (
      !resourceType ||
      (thresholdPercent !== 70 &&
        thresholdPercent !== 85 &&
        thresholdPercent !== 100)
    ) {
      continue;
    }

    const relayRes = await handleThresholdAlert(
      {
        operation: 'threshold-alert',
        tenantId: payload.tenantId,
        periodKey: payload.periodKey,
        resourceType,
        thresholdPercent,
        currentValue: Number(oData['currentValue'] ?? 0),
        limitValue: Number(oData['limitValue'] ?? 0),
        correlationId:
          typeof oData['correlationId'] === 'string' && oData['correlationId']
            ? oData['correlationId']
            : payload.correlationId,
        idempotencyKey:
          typeof oData['idempotencyKey'] === 'string' && oData['idempotencyKey']
            ? oData['idempotencyKey']
            : `usage-threshold-${outboxDoc.id}`,
      },
      deps,
    );
    outboxRelayedCount += 1;
    notificationsCreated += relayRes.notificationsCreated;
    emailQueued = emailQueued || relayRes.emailQueued;
  }

  return {
    operation: 'rollup-snapshot',
    tenantId: payload.tenantId,
    periodKey: payload.periodKey,
    deduplicated: false,
    notificationsCreated,
    emailQueued,
    outboxRelayedCount,
  };
}
