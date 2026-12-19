import {
  type TenantUsage,
  type UsageEvent,
  type UsageMeteringJobPayload,
} from '@fun-code/contracts';
import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { FirestoreService } from '../../common/firestore/firestore.service';
import {
  getCurrentUsagePeriodKey,
  getQuotasForPlan,
  type MeteredResourceType,
} from '../../config/plan-quotas';
import { QueueService } from '../../queue/queue.service';

export interface RecordUsageEventInput {
  tenantId: string;
  actorId?: string;
  usageType: MeteredResourceType;
  quantity: number;
  unit: string;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}

export interface ThresholdAlert {
  tenantId: string;
  periodKey: string;
  resourceType: MeteredResourceType;
  thresholdPercent: 70 | 85 | 100;
  currentValue: number;
  limitValue: number;
}

export interface ThresholdOutboxRecord extends ThresholdAlert {
  id: string;
  correlationId: string;
  idempotencyKey: string;
}

export interface RecordUsageResult {
  deduplicated: boolean;
  usage: TenantUsage;
  alertsTriggered: ThresholdAlert[];
}

const THRESHOLD_LEVELS: ReadonlyArray<70 | 85 | 100> = [70, 85, 100];

const RESOURCE_FIELD_MAP: Record<
  MeteredResourceType,
  keyof Pick<
    TenantUsage,
    | 'submissionsCount'
    | 'aiRequestsCount'
    | 'storageBytesUsed'
    | 'activeUsersCount'
    | 'computeSecondsUsed'
  >
> = {
  submissions: 'submissionsCount',
  aiRequests: 'aiRequestsCount',
  storageBytes: 'storageBytesUsed',
  activeUsers: 'activeUsersCount',
  computeSeconds: 'computeSecondsUsed',
};

export function buildUsageThresholdOutboxId(
  tenantId: string,
  periodKey: string,
  resourceType: MeteredResourceType,
  thresholdPercent: 70 | 85 | 100,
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

const OUTBOX_RELAY_LEASE_MS = 30_000;
const DEFAULT_OUTBOX_RELAY_INTERVAL_MS = 30_000;

@Injectable()
export class UsageMeteringService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UsageMeteringService.name);
  private relayTimer: ReturnType<typeof setInterval> | null = null;
  private relayInFlight = false;

  constructor(
    private readonly firestore: FirestoreService,
    @Optional() private readonly queueService?: QueueService,
  ) {}

  onModuleInit(): void {
    if (!this.queueService) {
      return;
    }

    const rawInterval = Number(
      process.env['USAGE_OUTBOX_RELAY_INTERVAL_MS'] ??
        DEFAULT_OUTBOX_RELAY_INTERVAL_MS,
    );
    const intervalMs =
      Number.isFinite(rawInterval) && rawInterval > 0
        ? Math.floor(rawInterval)
        : DEFAULT_OUTBOX_RELAY_INTERVAL_MS;

    this.relayTimer = setInterval(() => {
      void this.flushPendingThresholdOutbox().catch((err: unknown) => {
        this.logger.warn(
          `Scheduled usage outbox relay error: ${err instanceof Error ? err.message : 'Unknown error'}`,
        );
      });
    }, intervalMs);
    this.relayTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.relayTimer) {
      clearInterval(this.relayTimer);
      this.relayTimer = null;
    }
  }

  async recordUsage(input: RecordUsageEventInput): Promise<RecordUsageResult> {
    const periodKey = getCurrentUsagePeriodKey();
    const safeEventId = createHash('sha256')
      .update(`${input.tenantId}:${input.idempotencyKey}`)
      .digest('hex');

    const eventRef = this.firestore.collection('usageEvents').doc(safeEventId);
    const usageDocId = `${input.tenantId}_${periodKey}`;
    const usageRef = this.firestore.collection('tenantUsage').doc(usageDocId);
    const tenantRef = this.firestore.collection('tenants').doc(input.tenantId);

    const fieldName = RESOURCE_FIELD_MAP[input.usageType];
    const alertsTriggered: ThresholdAlert[] = [];
    const outboxRecords: ThresholdOutboxRecord[] = [];

    const resultUsage = await this.firestore.runTransaction(async (tx) => {
      const [existingEventSnap, usageSnap, tenantSnap] = await Promise.all([
        tx.get(eventRef),
        tx.get(usageRef),
        tx.get(tenantRef),
      ]);

      const plan =
        (tenantSnap.data()?.['plan'] as string | undefined) ?? 'spark-free';
      const quotas = getQuotasForPlan(plan);
      const limitValue = quotas[input.usageType];

      const existingUsageData = usageSnap.data() ?? {};
      const currentUsage: TenantUsage = {
        id: usageDocId,
        tenantId: input.tenantId,
        periodKey,
        submissionsCount: Number(existingUsageData['submissionsCount'] ?? 0),
        aiRequestsCount: Number(existingUsageData['aiRequestsCount'] ?? 0),
        storageBytesUsed: Number(existingUsageData['storageBytesUsed'] ?? 0),
        activeUsersCount: Number(existingUsageData['activeUsersCount'] ?? 0),
        computeSecondsUsed: Number(
          existingUsageData['computeSecondsUsed'] ?? 0,
        ),
        createdAt: this.firestore.normalizeTimestamp(
          existingUsageData['createdAt'],
        ),
        updatedAt: this.firestore.normalizeTimestamp(
          existingUsageData['updatedAt'],
        ),
      };

      if (existingEventSnap.exists) {
        return { deduplicated: true, usage: currentUsage };
      }

      const previousValue = currentUsage[fieldName];
      const nextValue = previousValue + input.quantity;
      const nowIso = new Date().toISOString();
      const serverTs = this.firestore.serverTimestamp();

      const eventRecord: Omit<UsageEvent, 'createdAt' | 'updatedAt'> & {
        createdAt: unknown;
        updatedAt: unknown;
      } = {
        id: safeEventId,
        tenantId: input.tenantId,
        actorId: input.actorId,
        usageType: input.usageType,
        quantity: input.quantity,
        unit: input.unit,
        idempotencyKey: input.idempotencyKey,
        metadata: input.metadata ?? {},
        occurredAt: nowIso,
        createdAt: serverTs,
        updatedAt: serverTs,
      };

      tx.set(eventRef, eventRecord);

      const updatedUsage: TenantUsage = {
        ...currentUsage,
        [fieldName]: nextValue,
        updatedAt: nowIso,
      };

      const existingCreatedAt: unknown = existingUsageData['createdAt'];

      tx.set(
        usageRef,
        {
          id: usageDocId,
          tenantId: input.tenantId,
          periodKey,
          submissionsCount: updatedUsage.submissionsCount,
          aiRequestsCount: updatedUsage.aiRequestsCount,
          storageBytesUsed: updatedUsage.storageBytesUsed,
          activeUsersCount: updatedUsage.activeUsersCount,
          computeSecondsUsed: updatedUsage.computeSecondsUsed,
          createdAt: usageSnap.exists ? existingCreatedAt : serverTs,
          updatedAt: serverTs,
        },
        { merge: true },
      );

      for (const threshold of THRESHOLD_LEVELS) {
        const prevPercent = limitValue > 0 ? (previousValue / limitValue) * 100 : 100;
        const nextPercent = limitValue > 0 ? (nextValue / limitValue) * 100 : 100;

        if (prevPercent < threshold && nextPercent >= threshold) {
          const alert: ThresholdAlert = {
            tenantId: input.tenantId,
            periodKey,
            resourceType: input.usageType,
            thresholdPercent: threshold,
            currentValue: nextValue,
            limitValue,
          };
          alertsTriggered.push(alert);

          const outboxId = buildUsageThresholdOutboxId(
            alert.tenantId,
            alert.periodKey,
            alert.resourceType,
            alert.thresholdPercent,
          );
          const idempotencyKey = `usage-threshold:${outboxId}`;
          const outboxRef = this.firestore
            .collection('usageThresholdOutbox')
            .doc(outboxId);

          tx.set(outboxRef, {
            id: outboxId,
            tenantId: alert.tenantId,
            periodKey: alert.periodKey,
            resourceType: alert.resourceType,
            thresholdPercent: alert.thresholdPercent,
            currentValue: alert.currentValue,
            limitValue: alert.limitValue,
            correlationId: safeEventId,
            idempotencyKey,
            status: 'PENDING',
            attempts: 0,
            createdAt: serverTs,
            updatedAt: serverTs,
          });

          outboxRecords.push({
            ...alert,
            id: outboxId,
            correlationId: safeEventId,
            idempotencyKey,
          });
        }
      }

      return { deduplicated: false, usage: updatedUsage };
    });

    for (const alert of alertsTriggered) {
      this.logger.warn(
        JSON.stringify({
          event: 'TENANT_USAGE_THRESHOLD_REACHED',
          ...alert,
        }),
      );
    }

    if (outboxRecords.length > 0 && this.queueService) {
      await this.dispatchOutboxAlerts(outboxRecords);
    }

    return {
      deduplicated: resultUsage.deduplicated,
      usage: resultUsage.usage,
      alertsTriggered,
    };
  }

  async flushPendingThresholdOutbox(limit = 50): Promise<number> {
    if (!this.queueService || this.relayInFlight) {
      return 0;
    }

    this.relayInFlight = true;
    try {
      const nowMs = Date.now();
      const [pendingSnap, relayingSnap] = await Promise.all([
        this.firestore
          .collection('usageThresholdOutbox')
          .where('status', '==', 'PENDING')
          .limit(limit)
          .get(),
        this.firestore
          .collection('usageThresholdOutbox')
          .where('status', '==', 'RELAYING')
          .limit(limit)
          .get(),
      ]);

      const byId = new Map<string, ThresholdOutboxRecord>();
      const candidateDocs = [...pendingSnap.docs, ...relayingSnap.docs];

      for (const docSnap of candidateDocs) {
        if (byId.has(docSnap.id)) {
          continue;
        }
        const data = docSnap.data();
        if (
          data['status'] === 'RELAYING' &&
          Number(data['relayLeaseExpiresAtMs'] ?? 0) > nowMs
        ) {
          continue;
        }

        const resourceType = data['resourceType'] as
          | MeteredResourceType
          | undefined;
        const thresholdPercent = Number(data['thresholdPercent']);
        if (
          typeof data['tenantId'] === 'string' &&
          typeof data['periodKey'] === 'string' &&
          resourceType &&
          (thresholdPercent === 70 ||
            thresholdPercent === 85 ||
            thresholdPercent === 100)
        ) {
          byId.set(docSnap.id, {
            id: docSnap.id,
            tenantId: data['tenantId'],
            periodKey: data['periodKey'],
            resourceType,
            thresholdPercent,
            currentValue: Number(data['currentValue'] ?? 0),
            limitValue: Number(data['limitValue'] ?? 0),
            correlationId: String(data['correlationId'] ?? docSnap.id),
            idempotencyKey: String(
              data['idempotencyKey'] ?? `usage-threshold:${docSnap.id}`,
            ),
          });
        }
      }

      return await this.dispatchOutboxAlerts(Array.from(byId.values()));
    } finally {
      this.relayInFlight = false;
    }
  }

  private async claimOutboxRelayLease(
    outboxId: string,
    relayLeaseOwner: string,
  ): Promise<number | null> {
    const outboxRef = this.firestore
      .collection('usageThresholdOutbox')
      .doc(outboxId);
    const nowMs = Date.now();
    const serverTs = this.firestore.serverTimestamp();

    return this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(outboxRef);
      if (!snap.exists) {
        return null;
      }

      const data: Record<string, unknown> = snap.data() ?? {};
      const status: unknown = data['status'];
      if (status === 'DISPATCHED' || status === 'COMPLETED') {
        return null;
      }

      if (
        status === 'RELAYING' &&
        Number(data['relayLeaseExpiresAtMs'] ?? 0) > nowMs
      ) {
        return null;
      }

      const attemptEpoch = Number(data['attempts'] ?? 0) + 1;
      tx.set(
        outboxRef,
        {
          status: 'RELAYING',
          relayLeaseOwner,
          relayLeaseExpiresAtMs: nowMs + OUTBOX_RELAY_LEASE_MS,
          attempts: attemptEpoch,
          updatedAt: serverTs,
        },
        { merge: true },
      );

      return attemptEpoch;
    });
  }

  private async dispatchOutboxAlerts(
    records: ReadonlyArray<ThresholdOutboxRecord>,
  ): Promise<number> {
    if (!this.queueService || records.length === 0) {
      return 0;
    }

    let dispatched = 0;
    for (const record of records) {
      const relayLeaseOwner = randomUUID();
      const attemptEpoch = await this.claimOutboxRelayLease(
        record.id,
        relayLeaseOwner,
      );
      if (attemptEpoch === null) {
        continue;
      }

      const payload: UsageMeteringJobPayload = {
        operation: 'threshold-alert',
        tenantId: record.tenantId,
        periodKey: record.periodKey,
        resourceType: record.resourceType,
        thresholdPercent: record.thresholdPercent,
        currentValue: record.currentValue,
        limitValue: record.limitValue,
        correlationId: record.correlationId,
        idempotencyKey: record.idempotencyKey,
      };

      const outboxRef = this.firestore
        .collection('usageThresholdOutbox')
        .doc(record.id);

      try {
        await this.queueService.usageMeteringQueue.add(
          'usage-threshold-alert',
          payload,
          { jobId: buildUsageAlertJobId(record.id, attemptEpoch) },
        );
        await this.firestore.runTransaction(async (tx) => {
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
              status: 'DISPATCHED',
              relayLeaseOwner: null,
              relayLeaseExpiresAtMs: 0,
              dispatchedAt: this.firestore.serverTimestamp(),
              dispatchedAtMs: Date.now(),
              updatedAt: this.firestore.serverTimestamp(),
            },
            { merge: true },
          );
        });
        dispatched += 1;
      } catch (error: unknown) {
        await this.firestore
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
                  error instanceof Error ? error.message : 'Queue unavailable',
                updatedAt: this.firestore.serverTimestamp(),
              },
              { merge: true },
            );
          })
          .catch(() => undefined);
        this.logger.warn(
          `Failed to dispatch usage threshold outbox "${record.id}": ${error instanceof Error ? error.message : 'Queue unavailable'}`,
        );
      }
    }

    return dispatched;
  }
}
