export class TenantFairnessExceededError extends Error {
  constructor(public readonly tenantId: string) {
    super(`Per-tenant fairness limit reached for "${tenantId}"`);
    this.name = 'TenantFairnessExceededError';
  }
}

/**
 * Coordinates per-tenant concurrent execution limits and prioritizes
 * priority-1 (`judge-run`) jobs ahead of priority-2 (`judge-submit`) jobs.
 */
export class FairnessCoordinator {
  private readonly activeByTenant = new Map<string, number>();
  private activePriority1Count = 0;

  constructor(private readonly maxConcurrentPerTenant: number) {}

  tryAcquire(tenantId: string, priority: number): boolean {
    // Yield priority-2 slots whenever priority-1 interactive runs are active and tenant already has work
    const tenantActive = this.activeByTenant.get(tenantId) ?? 0;
    if (tenantActive >= this.maxConcurrentPerTenant) {
      return false;
    }
    if (priority > 1 && this.activePriority1Count > 0 && tenantActive > 0) {
      return false;
    }

    this.activeByTenant.set(tenantId, tenantActive + 1);
    if (priority === 1) {
      this.activePriority1Count += 1;
    }
    return true;
  }

  release(tenantId: string, priority: number): void {
    const current = this.activeByTenant.get(tenantId) ?? 0;
    if (current <= 1) {
      this.activeByTenant.delete(tenantId);
    } else {
      this.activeByTenant.set(tenantId, current - 1);
    }

    if (priority === 1 && this.activePriority1Count > 0) {
      this.activePriority1Count -= 1;
    }
  }

  getActiveCount(tenantId: string): number {
    return this.activeByTenant.get(tenantId) ?? 0;
  }
}
