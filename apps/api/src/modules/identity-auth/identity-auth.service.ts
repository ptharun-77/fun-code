import { AccountStatus, type Membership, Role, type User } from '@fun-code/contracts';
import type { AcceptInvitationInput } from '@fun-code/validation';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as admin from 'firebase-admin';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import { AuditLogService } from '../platform-ops/audit-log.service';

export interface MeResponse {
  user: User;
  memberships: Membership[];
}

export interface AcceptInvitationResult {
  membership: Membership;
  activatedAt: string;
}

export interface RevokeSessionsResult {
  uid: string;
  revokedAt: string;
}

@Injectable()
export class IdentityAuthService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly firebaseAdmin: FirebaseAdminService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async getMe(auth: VerifiedAuthContext): Promise<MeResponse> {
    const userSnap = await this.firestore.collection('users').doc(auth.uid).get();
    if (!userSnap.exists) {
      throw new NotFoundException({
        code: 'USER_NOT_FOUND',
        message: 'User profile not found',
      });
    }

    const userData = userSnap.data() ?? {};
    const user: User = {
      ...userData,
      id: userSnap.id,
      email: String(userData['email'] ?? auth.email),
      displayName: String(userData['displayName'] ?? auth.displayName),
      status: (userData['status'] as AccountStatus | undefined) ?? auth.accountStatus,
      createdAt: this.firestore.normalizeTimestamp(userData['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(userData['updatedAt']),
    };

    const membershipSnaps = await this.firestore
      .getDb()
      .collectionGroup('memberships')
      .where('userId', '==', auth.uid)
      .get();

    const memberships: Membership[] = membershipSnaps.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        ...data,
        id: docSnap.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
      } as Membership;
    });

    return { user, memberships };
  }

  async acceptInvitation(
    auth: VerifiedAuthContext,
    input: AcceptInvitationInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<AcceptInvitationResult> {
    const tenantRef = this.firestore.collection('tenants').doc(input.tenantId);
    const membershipRef = tenantRef.collection('memberships').doc(auth.uid);
    const userRef = this.firestore.collection('users').doc(auth.uid);
    const nowIso = new Date().toISOString();

    const membership = await this.firestore.runTransaction(async (tx) => {
      const [tenantSnap, membershipSnap, userSnap] = await Promise.all([
        tx.get(tenantRef),
        tx.get(membershipRef),
        tx.get(userRef),
      ]);

      if (!tenantSnap.exists) {
        throw new NotFoundException({
          code: 'TENANT_NOT_FOUND',
          message: `Tenant "${input.tenantId}" does not exist`,
        });
      }

      if (!membershipSnap.exists) {
        throw new NotFoundException({
          code: 'INVITATION_NOT_FOUND',
          message: 'No pending invitation found for this user and tenant',
        });
      }

      const data = membershipSnap.data() ?? {};
      const currentStatus = data['status'] as AccountStatus | undefined;

      if (currentStatus === AccountStatus.ACTIVE) {
        throw new BadRequestException({
          code: 'INVITATION_ALREADY_ACCEPTED',
          message: 'Membership is already active',
        });
      }

      if (currentStatus !== AccountStatus.INVITED) {
        throw new BadRequestException({
          code: 'INVITATION_INVALID_STATE',
          message: `Cannot accept invitation from status ${String(currentStatus)}`,
        });
      }

      const serverTs = this.firestore.serverTimestamp();
      tx.update(membershipRef, {
        status: AccountStatus.ACTIVE,
        joinedAt: nowIso,
        updatedAt: serverTs,
      });

      if (
        userSnap.exists &&
        userSnap.data()?.['status'] === AccountStatus.INVITED
      ) {
        tx.update(userRef, {
          status: AccountStatus.ACTIVE,
          defaultTenantId:
            (userSnap.data()?.['defaultTenantId'] as string | undefined) ??
            input.tenantId,
          updatedAt: serverTs,
        });
      }

      return {
        ...data,
        id: membershipSnap.id,
        tenantId: input.tenantId,
        userId: auth.uid,
        status: AccountStatus.ACTIVE,
        joinedAt: nowIso,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: nowIso,
      } as Membership;
    });

    await this.auditLogService.record({
      tenantId: input.tenantId,
      actorId: auth.uid,
      actorRole: membership.role,
      action: 'INVITATION_ACCEPTED',
      targetType: 'membership',
      targetId: auth.uid,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: { status: AccountStatus.ACTIVE },
    });

    return {
      membership,
      activatedAt: nowIso,
    };
  }

  async revokeSessions(
    auth: VerifiedAuthContext,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<RevokeSessionsResult> {
    const app = this.firebaseAdmin.getApp();
    if (!app) {
      throw new ServiceUnavailableException({
        code: 'FIREBASE_AUTH_UNAVAILABLE',
        message: 'Authentication provider is not configured',
      });
    }

    await admin.auth(app).revokeRefreshTokens(auth.uid);
    const revokedAt = new Date().toISOString();

    await this.auditLogService.record({
      tenantId: auth.defaultTenantId ?? 'global',
      actorId: auth.uid,
      actorRole: auth.globalRole ?? Role.STUDENT,
      action: 'SESSIONS_REVOKED',
      targetType: 'user',
      targetId: auth.uid,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: { revokedAt },
    });

    return {
      uid: auth.uid,
      revokedAt,
    };
  }
}
