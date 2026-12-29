import {
  AccountStatus,
  type InvitationPreviewResponse,
  type Membership,
  Role,
  TenantStatus,
  type User,
} from '@fun-code/contracts';
import type { AcceptInvitationInput, UpdateMeInput } from '@fun-code/validation';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as admin from 'firebase-admin';
import { createHash } from 'node:crypto';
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

function hashInvitationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken.trim()).digest('hex');
}

function isValidRole(value: unknown): value is Role {
  return (
    typeof value === 'string' &&
    (Object.values(Role) as string[]).includes(value)
  );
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

  async previewInvitation(
    rawToken: string,
  ): Promise<InvitationPreviewResponse> {
    const trimmed = rawToken.trim();
    if (!trimmed) {
      return { status: 'invalid', message: 'Invitation token is required.' };
    }

    const tokenHash = hashInvitationToken(trimmed);
    const lookupSnap = await this.firestore
      .collection('invitationTokens')
      .doc(tokenHash)
      .get();

    let tenantId = lookupSnap.exists
      ? String(lookupSnap.data()?.['tenantId'] ?? '').trim()
      : '';
    let inviteSnap: admin.firestore.DocumentSnapshot | null = null;

    if (tenantId) {
      inviteSnap = await this.firestore
        .collection('tenants')
        .doc(tenantId)
        .collection('invitations')
        .doc(tokenHash)
        .get();
    } else {
      const groupSnap = await this.firestore
        .getDb()
        .collectionGroup('invitations')
        .where('tokenHash', '==', tokenHash)
        .limit(1)
        .get();
      const firstMatch = groupSnap.docs[0];
      if (firstMatch) {
        inviteSnap = firstMatch;
        tenantId = String(firstMatch.data()['tenantId'] ?? '').trim();
      }
    }

    if (!inviteSnap || !inviteSnap.exists || !tenantId) {
      return {
        status: 'invalid',
        message: 'This invitation link is invalid or has been revoked.',
      };
    }

    const data = inviteSnap.data() ?? {};
    const status = String(data['status'] ?? 'PENDING');
    if (status === 'ACCEPTED') {
      return {
        status: 'already_accepted',
        message: 'This invitation has already been accepted.',
      };
    }
    if (status === 'REVOKED') {
      return {
        status: 'invalid',
        message: 'This invitation has been revoked by an administrator.',
      };
    }

    const expiresAt =
      typeof data['expiresAt'] === 'string' ? data['expiresAt'] : undefined;
    if (expiresAt && Date.now() > Date.parse(expiresAt)) {
      return {
        status: 'expired',
        message: 'This invitation link has expired. Ask your administrator for a new invite.',
      };
    }

    const tenantSnap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .get();
    if (!tenantSnap.exists) {
      return {
        status: 'invalid',
        message: 'The invited institution no longer exists.',
      };
    }
    const tenantData = tenantSnap.data() ?? {};
    if (tenantData['status'] && tenantData['status'] !== TenantStatus.ACTIVE) {
      return {
        status: 'invalid',
        message: 'The invited institution is not currently active.',
      };
    }

    const role = isValidRole(data['role']) ? data['role'] : Role.STUDENT;
    return {
      status: 'valid',
      invitation: {
        tenantId,
        tenantName: String(
          data['tenantName'] ?? tenantData['name'] ?? tenantId,
        ),
        role,
        invitedEmail:
          typeof data['invitedEmail'] === 'string'
            ? data['invitedEmail']
            : undefined,
        expiresAt,
      },
    };
  }

  async updateMe(
    auth: VerifiedAuthContext,
    tenantId: string | undefined,
    input: UpdateMeInput,
  ): Promise<MeResponse> {
    const serverTs = this.firestore.serverTimestamp();
    if (input.displayName !== undefined) {
      await this.firestore
        .collection('users')
        .doc(auth.uid)
        .set(
          {
            displayName: input.displayName,
            updatedAt: serverTs,
          },
          { merge: true },
        );
    }

    const resolvedTenantId = tenantId?.trim() || auth.defaultTenantId;
    if (resolvedTenantId) {
      const profileUpdate: Record<string, unknown> = {
        userId: auth.uid,
        tenantId: resolvedTenantId,
        updatedAt: serverTs,
      };
      const fields = [
        'rollNumber',
        'department',
        'batch',
        'graduationYear',
        'preferredLanguage',
        'bio',
        'goals',
        'githubUrl',
        'linkedinUrl',
        'portfolioUrl',
        'privacy',
      ] as const;
      for (const field of fields) {
        if (input[field] !== undefined) {
          profileUpdate[field] = input[field];
        }
      }

      await this.firestore
        .collection('tenants')
        .doc(resolvedTenantId)
        .collection('studentProfiles')
        .doc(auth.uid)
        .set(profileUpdate, { merge: true });
    }

    return this.getMe(auth);
  }

  async acceptInvitation(
    auth: VerifiedAuthContext,
    input: AcceptInvitationInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<AcceptInvitationResult> {
    if ('token' in input) {
      return this.acceptInvitationByToken(auth, input.token, meta);
    }
    return this.acceptInvitationByTenantId(auth, input.tenantId, meta);
  }

  private async acceptInvitationByToken(
    auth: VerifiedAuthContext,
    rawToken: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<AcceptInvitationResult> {
    if (auth.emailVerified !== true) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before accepting an invitation.',
      });
    }
    if (
      auth.accountStatus === AccountStatus.SUSPENDED ||
      auth.accountStatus === AccountStatus.LOCKED ||
      auth.accountStatus === AccountStatus.DELETED
    ) {
      throw new ForbiddenException({
        code: `ACCOUNT_${auth.accountStatus}`,
        message: `Account cannot accept invitations while ${auth.accountStatus}`,
      });
    }

    const tokenHash = hashInvitationToken(rawToken);
    const lookupRef = this.firestore.collection('invitationTokens').doc(tokenHash);
    const lookupSnap = await lookupRef.get();

    let tenantId = lookupSnap.exists
      ? String(lookupSnap.data()?.['tenantId'] ?? '').trim()
      : '';
    if (!tenantId) {
      const groupSnap = await this.firestore
        .getDb()
        .collectionGroup('invitations')
        .where('tokenHash', '==', tokenHash)
        .limit(1)
        .get();
      const firstMatch = groupSnap.docs[0];
      if (firstMatch) {
        tenantId = String(firstMatch.data()['tenantId'] ?? '').trim();
      }
    }

    if (!tenantId) {
      throw new NotFoundException({
        code: 'INVITATION_NOT_FOUND',
        message: 'Invitation token is invalid or no longer exists.',
      });
    }

    const tenantRef = this.firestore.collection('tenants').doc(tenantId);
    const inviteRef = tenantRef.collection('invitations').doc(tokenHash);
    const userRef = this.firestore.collection('users').doc(auth.uid);
    const membershipRef = tenantRef.collection('memberships').doc(auth.uid);
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const membership = await this.firestore.runTransaction(async (tx) => {
      const [inviteSnap, tenantSnap, userSnap, membershipSnap] = await Promise.all([
        tx.get(inviteRef),
        tx.get(tenantRef),
        tx.get(userRef),
        tx.get(membershipRef),
      ]);

      if (!inviteSnap.exists) {
        throw new NotFoundException({
          code: 'INVITATION_NOT_FOUND',
          message: 'Invitation token is invalid or no longer exists.',
        });
      }

      const inv = inviteSnap.data() ?? {};
      const invStatus = String(inv['status'] ?? 'PENDING');
      if (invStatus === 'ACCEPTED') {
        throw new ConflictException({
          code: 'INVITATION_ALREADY_ACCEPTED',
          message: 'This invitation has already been accepted.',
        });
      }
      if (invStatus === 'REVOKED') {
        throw new BadRequestException({
          code: 'INVITATION_REVOKED',
          message: 'This invitation has been revoked.',
        });
      }

      const expiresAt = typeof inv['expiresAt'] === 'string' ? inv['expiresAt'] : '';
      if (expiresAt && Date.now() > Date.parse(expiresAt)) {
        throw new BadRequestException({
          code: 'INVITATION_EXPIRED',
          message: 'This invitation has expired.',
        });
      }

      const invitedEmail = String(inv['invitedEmail'] ?? '').trim().toLowerCase();
      const callerEmail = auth.email.trim().toLowerCase();
      if (!invitedEmail || !callerEmail || invitedEmail !== callerEmail) {
        throw new ForbiddenException({
          code: 'INVITATION_EMAIL_MISMATCH',
          message: 'Authenticated email does not match the invitation target.',
        });
      }

      if (!tenantSnap.exists) {
        throw new NotFoundException({
          code: 'TENANT_NOT_FOUND',
          message: `Tenant "${tenantId}" does not exist`,
        });
      }
      const tenantData = tenantSnap.data() ?? {};
      if (tenantData['status'] && tenantData['status'] !== TenantStatus.ACTIVE) {
        throw new ForbiddenException({
          code: `TENANT_${String(tenantData['status'])}`,
          message: 'Cannot accept an invitation for an inactive tenant.',
        });
      }

      const role = isValidRole(inv['role']) ? inv['role'] : Role.STUDENT;
      const department =
        typeof inv['department'] === 'string' ? inv['department'] : undefined;
      const invitedBy =
        typeof inv['invitedBy'] === 'string' ? inv['invitedBy'] : undefined;
      const placeholderUserId =
        typeof inv['placeholderUserId'] === 'string'
          ? inv['placeholderUserId']
          : undefined;

      if (membershipSnap.exists && membershipSnap.data()?.['status'] === AccountStatus.ACTIVE) {
        throw new ConflictException({
          code: 'MEMBERSHIP_ALREADY_ACTIVE',
          message: 'Your membership in this workspace is already active.',
        });
      }

      const existingUser = userSnap.exists ? (userSnap.data() ?? {}) : {};
      const userPayload: Record<string, unknown> = {
        id: auth.uid,
        email: callerEmail,
        displayName:
          typeof existingUser['displayName'] === 'string' &&
          existingUser['displayName'].trim().length > 0
            ? existingUser['displayName']
            : auth.displayName,
        status: AccountStatus.ACTIVE,
        defaultTenantId:
          typeof existingUser['defaultTenantId'] === 'string'
            ? existingUser['defaultTenantId']
            : tenantId,
        updatedAt: serverTs,
      };
      if (!userSnap.exists) {
        userPayload['createdAt'] = serverTs;
      }
      tx.set(userRef, userPayload, { merge: true });

      const membershipPayload: Record<string, unknown> = {
        id: auth.uid,
        tenantId,
        userId: auth.uid,
        role,
        status: AccountStatus.ACTIVE,
        joinedAt: nowIso,
        updatedAt: serverTs,
      };
      if (department) membershipPayload['department'] = department;
      if (invitedBy) membershipPayload['invitedBy'] = invitedBy;
      if (!membershipSnap.exists) {
        membershipPayload['createdAt'] = serverTs;
      }
      tx.set(membershipRef, membershipPayload, { merge: true });

      tx.set(
        inviteRef,
        {
          status: 'ACCEPTED',
          acceptedByUid: auth.uid,
          acceptedAt: serverTs,
          updatedAt: serverTs,
        },
        { merge: true },
      );

      if (
        placeholderUserId &&
        placeholderUserId !== auth.uid &&
        placeholderUserId.startsWith('invited_')
      ) {
        tx.delete(tenantRef.collection('memberships').doc(placeholderUserId));
        tx.delete(this.firestore.collection('users').doc(placeholderUserId));
      }

      return {
        id: auth.uid,
        tenantId,
        userId: auth.uid,
        role,
        status: AccountStatus.ACTIVE,
        ...(department ? { department } : {}),
        ...(invitedBy ? { invitedBy } : {}),
        joinedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      } satisfies Membership;
    });

    await this.auditLogService.record({
      tenantId,
      actorId: auth.uid,
      actorRole: membership.role,
      action: 'INVITATION_ACCEPTED',
      targetType: 'membership',
      targetId: auth.uid,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: { status: AccountStatus.ACTIVE, via: 'token' },
    });

    return { membership, activatedAt: nowIso };
  }

  private async acceptInvitationByTenantId(
    auth: VerifiedAuthContext,
    tenantId: string,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<AcceptInvitationResult> {
    if (auth.isProvisioned === false) {
      throw new ForbiddenException({
        code: 'INVITATION_TOKEN_REQUIRED',
        message: 'A valid invitation token is required to provision a new account.',
      });
    }
    if (auth.emailVerified === false) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before accepting an invitation.',
      });
    }

    const tenantRef = this.firestore.collection('tenants').doc(tenantId);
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
          message: `Tenant "${tenantId}" does not exist`,
        });
      }
      const tenantData = tenantSnap.data() ?? {};
      if (tenantData['status'] && tenantData['status'] !== TenantStatus.ACTIVE) {
        throw new ForbiddenException({
          code: `TENANT_${String(tenantData['status'])}`,
          message: 'Cannot accept an invitation for an inactive tenant.',
        });
      }

      if (!membershipSnap.exists) {
        throw new NotFoundException({
          code: 'INVITATION_NOT_FOUND',
          message: 'No pending invitation found for this user and tenant',
        });
      }

      const data = membershipSnap.data() ?? {};
      const invitedEmail =
        typeof data['invitedEmail'] === 'string'
          ? data['invitedEmail'].trim().toLowerCase()
          : '';
      if (invitedEmail && invitedEmail !== auth.email.trim().toLowerCase()) {
        throw new ForbiddenException({
          code: 'INVITATION_EMAIL_MISMATCH',
          message: 'Authenticated email does not match the invitation target.',
        });
      }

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
            tenantId,
          updatedAt: serverTs,
        });
      }

      return {
        ...data,
        id: membershipSnap.id,
        tenantId,
        userId: auth.uid,
        status: AccountStatus.ACTIVE,
        joinedAt: nowIso,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: nowIso,
      } as Membership;
    });

    await this.auditLogService.record({
      tenantId,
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
