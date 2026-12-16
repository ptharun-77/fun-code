import type { TenantUsage } from '@fun-code/contracts';
import {
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import {
  getCurrentUsagePeriodKey,
  getQuotasForPlan,
  type MeteredResourceType,
  type TenantPlanQuotas,
} from '../../config/plan-quotas';

export interface TenantQuotaSnapshot {
  tenantId: string;
  periodKey: string;
  plan: string;
  usage: TenantUsage;
  quotas: TenantPlanQuotas;
  utilizationPercent: Record<MeteredResourceType, number>;
}

const USAGE_FIELD_MAP: Record<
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
export class TenantQuotaService {
  constructor(private readonly firestore: FirestoreService) {}

  async assertWithinQuota(
    tenantId: string,
    resourceType: MeteredResourceType,
    incrementBy = 1,
  ): Promise<void> {
    const snapshot = await this.getUsageSnapshot(tenantId);
    const field = USAGE_FIELD_MAP[resourceType];
    const current = snapshot.usage[field];
    const limit = snapshot.quotas[resourceType];

    if (current + incrementBy > limit) {
      throw new HttpException(
        {
          code: 'TENANT_QUOTA_EXCEEDED',
          message: `Tenant quota exceeded for ${resourceType}`,
          details: {
            tenantId,
            resourceType,
            current,
            limit,
            plan: snapshot.plan,
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async getUsageSnapshot(tenantId: string): Promise<TenantQuotaSnapshot> {
    const periodKey = getCurrentUsagePeriodKey();
    const tenantSnap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .get();

    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'TENANT_NOT_FOUND',
        message: `Tenant "${tenantId}" does not exist`,
      });
    }

    const plan = String(tenantSnap.data()?.['plan'] ?? 'spark-free');
    const quotas = getQuotasForPlan(plan);
    const usageDocId = `${tenantId}_${periodKey}`;
    const usageSnap = await this.firestore
      .collection('tenantUsage')
      .doc(usageDocId)
      .get();

    const data = usageSnap.data() ?? {};
    const nowIso = new Date().toISOString();

    const usage: TenantUsage = {
      id: usageDocId,
      tenantId,
      periodKey,
      submissionsCount: Number(data['submissionsCount'] ?? 0),
      aiRequestsCount: Number(data['aiRequestsCount'] ?? 0),
      storageBytesUsed: Number(data['storageBytesUsed'] ?? 0),
      activeUsersCount: Number(data['activeUsersCount'] ?? 0),
      computeSecondsUsed: Number(data['computeSecondsUsed'] ?? 0),
      createdAt: usageSnap.exists
        ? this.firestore.normalizeTimestamp(data['createdAt'])
        : nowIso,
      updatedAt: usageSnap.exists
        ? this.firestore.normalizeTimestamp(data['updatedAt'])
        : nowIso,
    };

    const pct = (value: number, max: number): number =>
      max > 0 ? Math.min(100, Math.round((value / max) * 10000) / 100) : 100;

    return {
      tenantId,
      periodKey,
      plan,
      usage,
      quotas,
      utilizationPercent: {
        submissions: pct(usage.submissionsCount, quotas.submissions),
        aiRequests: pct(usage.aiRequestsCount, quotas.aiRequests),
        storageBytes: pct(usage.storageBytesUsed, quotas.storageBytes),
        activeUsers: pct(usage.activeUsersCount, quotas.activeUsers),
        computeSeconds: pct(usage.computeSecondsUsed, quotas.computeSeconds),
      },
    };
  }
}
