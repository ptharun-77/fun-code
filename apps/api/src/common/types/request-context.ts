import type { AccountStatus, Role } from '@fun-code/contracts';
import type { Request } from 'express';

export interface VerifiedAuthContext {
  uid: string;
  email: string;
  displayName: string;
  accountStatus: AccountStatus;
  emailVerified?: boolean;
  isProvisioned?: boolean;
  globalRole?: Role;
  defaultTenantId?: string;
}

export interface VerifiedTenantContext {
  tenantId: string;
  role: Role;
  isEmergencyAccess: boolean;
  emergencyReason?: string;
}

export interface AppRequest extends Request {
  requestId: string;
  auth?: VerifiedAuthContext;
  tenantContext?: VerifiedTenantContext;
}
