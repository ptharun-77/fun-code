import {
  AccountStatus,
  type CursorPaginationResult,
  type Membership,
  Role,
  type Tenant,
  TenantStatus,
} from '@fun-code/contracts';
import type {
  CreateTenantInput,
  CreateTenantInvitationInput,
  CursorPaginationQueryInput,
  UpdateTenantInput,
  UpdateTenantStatusInput,
} from '@fun-code/validation';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { EMAIL_PORT, type EmailPort } from '../../common/ports/email.port';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { getCurrentUsagePeriodKey } from '../../config/plan-quotas';
import { AuditLogService } from '../platform-ops/audit-log.service';
import {
  TenantQuotaService,
  type TenantQuotaSnapshot,
} from './tenant-quota.service';
import { TenantsRepository } from './tenants.repository';

export interface InvitationCreatedResult {
  membership: Membership;
  userId: string;
  email: string;
}

const ALLOWED_STATUS_TRANSITIONS: Record<TenantStatus, readonly TenantStatus[]> = {
  [TenantStatus.ACTIVE]: [TenantStatus.SUSPENDED, TenantStatus.ARCHIVED],
  [TenantStatus.SUSPENDED]: [TenantStatus.ACTIVE, TenantStatus.ARCHIVED],
  [TenantStatus.ARCHIVED]: [TenantStatus.ACTIVE],
};

@Injectable()
export class TenantsService {
  constructor(
    private readonly tenantsRepository: TenantsRepository,
    private readonly tenantQuotaService: TenantQuotaService,
    private readonly firestore: FirestoreService,
    private readonly auditLogService: AuditLogService,
    @Inject(EMAIL_PORT) private readonly emailPort: EmailPort,
  ) {}

  async listTenants(
    auth: VerifiedAuthContext,
    query: CursorPaginationQueryInput,
  ): Promise<CursorPaginationResult<Tenant>> {
    const isGlobalAdmin =
      auth.globalRole === Role.SUPER_ADMIN ||
      auth.globalRole === Role.PLATFORM_ADMIN;

    if (isGlobalAdmin) {
      return this.tenantsRepository.list({
        cursor: query.cursor,
        limit: query.limit,
      });
    }

    const membershipSnaps = await this.firestore
      .getDb()
      .collectionGroup('memberships')
      .where('userId', '==', auth.uid)
      .where('status', '==', AccountStatus.ACTIVE)
      .get();

    const tenantIds = Array.from(
      new Set(
        membershipSnaps.docs
          .map((d) => {
            const raw = d.data() as Record<string, unknown>;
            return raw['tenantId'];
          })
          .filter((v): v is string => typeof v === 'string' && v.length > 0),
      ),
    );

    const tenants = await Promise.all(
      tenantIds.map((id) => this.tenantsRepository.findById(id)),
    );
    const activeItems = tenants.filter(
      (t): t is Tenant => t !== null && t.status === TenantStatus.ACTIVE,
    );

    return {
      items: activeItems.slice(0, query.limit),
      nextCursor: null,
      hasMore: false,
    };
  }

  async createTenant(
    auth: VerifiedAuthContext,
    input: CreateTenantInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<Tenant> {
    const existing = await this.tenantsRepository.findBySlug(input.slug);
    if (existing) {
      throw new ConflictException({
        code: 'TENANT_SLUG_TAKEN',
        message: `Tenant slug "${input.slug}" is already in use`,
      });
    }

    const tenant = await this.tenantsRepository.create({
      name: input.name,
      slug: input.slug,
      status: TenantStatus.ACTIVE,
      domain: input.domain,
      logoUrl: input.logoUrl,
      plan: input.plan,
      settings: input.settings,
    });

    const periodKey = getCurrentUsagePeriodKey();
    const usageDocId = `${tenant.id}_${periodKey}`;
    const serverTs = this.firestore.serverTimestamp();

    await this.firestore.collection('tenantUsage').doc(usageDocId).set({
      id: usageDocId,
      tenantId: tenant.id,
      periodKey,
      submissionsCount: 0,
      aiRequestsCount: 0,
      storageBytesUsed: 0,
      activeUsersCount: 0,
      computeSecondsUsed: 0,
      createdAt: serverTs,
      updatedAt: serverTs,
    });

    await this.auditLogService.record({
      tenantId: tenant.id,
      actorId: auth.uid,
      actorRole: auth.globalRole ?? Role.PLATFORM_ADMIN,
      action: 'TENANT_CREATED',
      targetType: 'tenant',
      targetId: tenant.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        name: tenant.name,
        slug: tenant.slug,
        plan: tenant.plan,
        status: tenant.status,
      },
    });

    return tenant;
  }

  async getTenantById(tenantId: string): Promise<Tenant> {
    const tenant = await this.tenantsRepository.findById(tenantId);
    if (!tenant) {
      throw new NotFoundException({
        code: 'TENANT_NOT_FOUND',
        message: `Tenant "${tenantId}" does not exist`,
      });
    }
    return tenant;
  }

  async updateTenant(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateTenantInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<Tenant> {
    if (input.status !== undefined) {
      throw new BadRequestException({
        code: 'USE_TENANT_STATUS_ENDPOINT',
        message:
          'Tenant status transitions must use POST /api/v1/tenants/:tenantId/status with a reason',
      });
    }

    const updated = await this.tenantsRepository.update(tenantId, input);

    await this.auditLogService.record({
      tenantId,
      actorId,
      actorRole,
      action: 'TENANT_UPDATED',
      targetType: 'tenant',
      targetId: tenantId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: input,
    });

    return updated;
  }

  async updateTenantStatus(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: UpdateTenantStatusInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<Tenant> {
    const current = await this.getTenantById(tenantId);
    const allowedNext = ALLOWED_STATUS_TRANSITIONS[current.status];

    if (!allowedNext.includes(input.status)) {
      throw new BadRequestException({
        code: 'INVALID_TENANT_STATUS_TRANSITION',
        message: `Cannot transition tenant from ${current.status} to ${input.status}`,
      });
    }

    const updated = await this.tenantsRepository.update(tenantId, {
      status: input.status,
    });

    await this.auditLogService.record({
      tenantId,
      actorId,
      actorRole,
      action: 'TENANT_STATUS_CHANGED',
      targetType: 'tenant',
      targetId: tenantId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        previousStatus: current.status,
        newStatus: input.status,
        reason: input.reason,
      },
    });

    return updated;
  }

  async inviteMember(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    input: CreateTenantInvitationInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<InvitationCreatedResult> {
    this.assertInviteRoleAllowed(actorRole, input.role);
    await this.tenantQuotaService.assertWithinQuota(tenantId, 'activeUsers', 1);

    const tenant = await this.getTenantById(tenantId);
    const normalizedEmail = input.email.toLowerCase();

    const userQuery = await this.firestore
      .collection('users')
      .where('email', '==', normalizedEmail)
      .limit(1)
      .get();

    const serverTs = this.firestore.serverTimestamp();
    const nowIso = new Date().toISOString();
    let userId: string;

    const existingUser = userQuery.docs[0];
    if (existingUser) {
      userId = existingUser.id;
    } else {
      userId = `invited_${randomUUID()}`;
      await this.firestore.collection('users').doc(userId).set({
        id: userId,
        email: normalizedEmail,
        displayName: normalizedEmail.split('@')[0] ?? normalizedEmail,
        status: AccountStatus.INVITED,
        defaultTenantId: tenantId,
        createdAt: serverTs,
        updatedAt: serverTs,
      });
    }

    const membershipRef = this.firestore
      .collection('tenants')
      .doc(tenantId)
      .collection('memberships')
      .doc(userId);

    const existingMembership = await membershipRef.get();
    if (
      existingMembership.exists &&
      existingMembership.data()?.['status'] === AccountStatus.ACTIVE
    ) {
      throw new ConflictException({
        code: 'MEMBERSHIP_ALREADY_ACTIVE',
        message: 'User is already an active member of this tenant',
      });
    }

    const rawToken = randomBytes(24).toString('base64url');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const membershipPayload: Record<string, unknown> = {
      id: userId,
      tenantId,
      userId,
      role: input.role,
      status: AccountStatus.INVITED,
      invitedBy: actorId,
      invitedEmail: normalizedEmail,
      invitationTokenHash: tokenHash,
      invitationExpiresAt: expiresAt,
      createdAt: serverTs,
      updatedAt: serverTs,
    };

    if (input.department !== undefined) {
      membershipPayload['department'] = input.department;
    }

    await membershipRef.set(membershipPayload);

    const invitationPayload: Record<string, unknown> = {
      id: tokenHash,
      tokenHash,
      tenantId,
      tenantName: tenant.name,
      invitedEmail: normalizedEmail,
      role: input.role,
      placeholderUserId: userId,
      invitedBy: actorId,
      status: 'PENDING',
      expiresAt,
      createdAt: serverTs,
      updatedAt: serverTs,
    };
    if (input.department !== undefined) {
      invitationPayload['department'] = input.department;
    }

    await Promise.all([
      this.firestore
        .collection('tenants')
        .doc(tenantId)
        .collection('invitations')
        .doc(tokenHash)
        .set(invitationPayload),
      this.firestore.collection('invitationTokens').doc(tokenHash).set({
        tokenHash,
        tenantId,
        expiresAt,
        createdAt: serverTs,
      }),
    ]);

    await this.emailPort.sendEmail({
      to: normalizedEmail,
      subject: `You are invited to ${tenant.name} on FUN CODE`,
      text: `You have been invited as ${input.role} to join ${tenant.name} (tenant: ${tenantId}). Accept your invitation at: /invite/${rawToken}`,
    });

    await this.auditLogService.record({
      tenantId,
      actorId,
      actorRole,
      action: 'TENANT_INVITATION_CREATED',
      targetType: 'membership',
      targetId: userId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        email: normalizedEmail,
        invitedRole: input.role,
        department: input.department,
      },
    });

    const membership: Membership = {
      id: userId,
      tenantId,
      userId,
      role: input.role,
      status: AccountStatus.INVITED,
      department: input.department,
      invitedBy: actorId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    return {
      membership,
      userId,
      email: normalizedEmail,
    };
  }

  async getTenantUsage(tenantId: string): Promise<TenantQuotaSnapshot> {
    return this.tenantQuotaService.getUsageSnapshot(tenantId);
  }

  private assertInviteRoleAllowed(actorRole: Role, targetRole: Role): void {
    if (
      actorRole !== Role.SUPER_ADMIN &&
      (targetRole === Role.SUPER_ADMIN || targetRole === Role.PLATFORM_ADMIN)
    ) {
      throw new ForbiddenException({
        code: 'ROLE_ESCALATION_DENIED',
        message: 'Caller cannot invite platform-wide administrative roles',
      });
    }

    if (
      actorRole === Role.COLLEGE_COORDINATOR &&
      targetRole === Role.COLLEGE_ADMIN
    ) {
      throw new ForbiddenException({
        code: 'ROLE_ESCALATION_DENIED',
        message: 'College Coordinator cannot invite College Admin',
      });
    }
  }
}
