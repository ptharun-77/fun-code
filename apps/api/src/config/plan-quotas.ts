export type MeteredResourceType =
  | 'submissions'
  | 'aiRequests'
  | 'storageBytes'
  | 'activeUsers'
  | 'computeSeconds';

export type TenantPlanQuotas = Record<MeteredResourceType, number>;

const DEFAULT_PLAN_QUOTAS: TenantPlanQuotas = {
  submissions: 5000,
  aiRequests: 1000,
  storageBytes: 1024 * 1024 * 1024, // 1 GiB
  activeUsers: 250,
  computeSeconds: 18000,
};

export const PLAN_QUOTAS: Record<string, TenantPlanQuotas> = {
  'spark-free': DEFAULT_PLAN_QUOTAS,
  'college-pro': {
    submissions: 100000,
    aiRequests: 25000,
    storageBytes: 50 * 1024 * 1024 * 1024, // 50 GiB
    activeUsers: 5000,
    computeSeconds: 360000,
  },
  enterprise: {
    submissions: 1000000,
    aiRequests: 250000,
    storageBytes: 500 * 1024 * 1024 * 1024, // 500 GiB
    activeUsers: 50000,
    computeSeconds: 3600000,
  },
};

export function getQuotasForPlan(plan: string): TenantPlanQuotas {
  return PLAN_QUOTAS[plan] ?? DEFAULT_PLAN_QUOTAS;
}

export function getCurrentUsagePeriodKey(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}
