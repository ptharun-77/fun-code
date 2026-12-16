import type { TenantUsage, UsageEvent } from '@fun-code/contracts';
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { FirestoreService } from '../../common/firestore/firestore.service';
import {
  getCurrentUsagePeriodKey,
  getQuotasForPlan,
  type MeteredResourceType,
} from '../../config/plan-quotas';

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

@Injectable()
export class UsageMeteringService {
  private readonly logger = new Logger(UsageMeteringService.name);

  constructor(private readonly firestore: FirestoreService) {}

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
          alertsTriggered.push({
            tenantId: input.tenantId,
            periodKey,
            resourceType: input.usageType,
            thresholdPercent: threshold,
            currentValue: nextValue,
            limitValue,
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

    return {
      deduplicated: resultUsage.deduplicated,
      usage: resultUsage.usage,
      alertsTriggered,
    };
  }
}
