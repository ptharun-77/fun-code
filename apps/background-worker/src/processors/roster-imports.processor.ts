import {
  AccountStatus,
  type EmailNotificationJobPayload,
  Role,
} from '@fun-code/contracts';
import {
  rosterImportCsvRowSchema,
  rosterImportJobSchema,
} from '@fun-code/validation';
import { parse as parseCsv } from 'csv-parse/sync';
import * as admin from 'firebase-admin';
import { createHash } from 'node:crypto';
import type { BackgroundWorkerConfig } from '../config.js';

export interface RosterRowError {
  rowNumber: number;
  email?: string;
  reason: string;
}

export interface RosterImportProcessResult {
  importId: string;
  tenantId: string;
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  rejectedCount: number;
  emailsEnqueued: number;
  deduplicated: boolean;
  errors: RosterRowError[];
}

export const PRIVILEGED_ROSTER_ROLES: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.PLATFORM_ADMIN,
  Role.COLLEGE_ADMIN,
]);

export const ALLOWED_ROSTER_ROLES: ReadonlySet<Role> = new Set([
  Role.STUDENT,
  Role.MENTOR,
  Role.CONTENT_REVIEWER,
  Role.CONTEST_MANAGER,
  Role.COLLEGE_COORDINATOR,
]);

export function assertAuthorizedRosterRole(role: Role): void {
  if (PRIVILEGED_ROSTER_ROLES.has(role) || !ALLOWED_ROSTER_ROLES.has(role)) {
    throw new Error(
      `Role "${role}" cannot be granted via CSV roster import`,
    );
  }
}

export async function processRosterImportJob(
  rawPayload: unknown,
  deps: {
    db: admin.firestore.Firestore;
    config: Pick<BackgroundWorkerConfig, 'rosterMaxBytes' | 'rosterMaxRows'>;
    enqueueEmail?: (payload: EmailNotificationJobPayload) => Promise<void>;
  },
): Promise<RosterImportProcessResult> {
  const payload = rosterImportJobSchema.parse(rawPayload);

  if (payload.defaultRole) {
    assertAuthorizedRosterRole(payload.defaultRole);
  }

  const byteLength = Buffer.byteLength(payload.csvContent, 'utf8');
  if (byteLength > deps.config.rosterMaxBytes) {
    throw new Error(
      `CSV payload size (${byteLength} bytes) exceeds limit (${deps.config.rosterMaxBytes} bytes)`,
    );
  }

  const importRef = deps.db.collection('rosterImports').doc(payload.importId);
  const existingImport = await importRef.get();
  if (existingImport.exists) {
    const existingData = existingImport.data() ?? {};
    if (
      typeof existingData['tenantId'] === 'string' &&
      existingData['tenantId'] !== payload.tenantId
    ) {
      throw new Error(
        `Tenant isolation violation for roster import "${payload.importId}"`,
      );
    }

    if (
      existingData['status'] === 'COMPLETED' &&
      existingData['idempotencyKey'] === payload.idempotencyKey
    ) {
      return {
        importId: payload.importId,
        tenantId: payload.tenantId,
        totalRows: Number(existingData['totalRows'] ?? 0),
        importedCount: Number(existingData['importedCount'] ?? 0),
        skippedCount: Number(existingData['skippedCount'] ?? 0),
        rejectedCount: Number(existingData['rejectedCount'] ?? 0),
        emailsEnqueued: Number(existingData['emailsEnqueued'] ?? 0),
        deduplicated: true,
        errors: Array.isArray(existingData['errors'])
          ? (existingData['errors'] as RosterRowError[])
          : [],
      };
    }
  }

  const rawRows: unknown[] = parseCsv(payload.csvContent, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });

  if (rawRows.length === 0) {
    throw new Error('CSV roster import contains no data rows');
  }

  if (rawRows.length > deps.config.rosterMaxRows) {
    throw new Error(
      `CSV row count (${rawRows.length}) exceeds limit (${deps.config.rosterMaxRows})`,
    );
  }

  const serverTs = admin.firestore.FieldValue.serverTimestamp();
  const tenantRef = deps.db.collection('tenants').doc(payload.tenantId);
  const tenantSnap = await tenantRef.get();
  const tenantName = String(
    tenantSnap.data()?.['name'] ?? payload.tenantId,
  );

  let importedCount = 0;
  let skippedCount = 0;
  let rejectedCount = 0;
  let emailsEnqueued = 0;
  const errors: RosterRowError[] = [];

  for (let index = 0; index < rawRows.length; index += 1) {
    const rowNumber = index + 2; // 1-indexed including header
    const rawRow = rawRows[index];

    if (typeof rawRow !== 'object' || rawRow === null) {
      rejectedCount += 1;
      errors.push({ rowNumber, reason: 'Malformed CSV row' });
      continue;
    }

    const record = { ...(rawRow as Record<string, unknown>) };
    if (
      (record['role'] === undefined || record['role'] === '') &&
      payload.defaultRole
    ) {
      record['role'] = payload.defaultRole;
    }
    if (record['department'] === '') {
      delete record['department'];
    }
    if (record['batch'] === '') {
      delete record['batch'];
    }

    const parsed = rosterImportCsvRowSchema.safeParse(record);
    if (!parsed.success) {
      rejectedCount += 1;
      errors.push({
        rowNumber,
        email:
          typeof record['email'] === 'string' ? record['email'] : undefined,
        reason: parsed.error.issues.map((i) => i.message).join('; '),
      });
      continue;
    }

    const row = parsed.data;
    if (
      PRIVILEGED_ROSTER_ROLES.has(row.role) ||
      !ALLOWED_ROSTER_ROLES.has(row.role)
    ) {
      rejectedCount += 1;
      errors.push({
        rowNumber,
        email: row.email.toLowerCase(),
        reason: `Unauthorized privileged role "${row.role}" rejected`,
      });
      continue;
    }

    const normalizedEmail = row.email.toLowerCase();
    const userQuery = await deps.db
      .collection('users')
      .where('email', '==', normalizedEmail)
      .limit(1)
      .get();

    const deterministicInvitedUid = `invited_${createHash('sha256')
      .update(normalizedEmail)
      .digest('hex')
      .slice(0, 20)}`;
    const existingUser = userQuery.docs[0];
    const userId = existingUser ? existingUser.id : deterministicInvitedUid;

    if (!existingUser) {
      await deps.db.collection('users').doc(userId).set(
        {
          id: userId,
          email: normalizedEmail,
          displayName: row.displayName,
          status: AccountStatus.INVITED,
          defaultTenantId: payload.tenantId,
          createdAt: serverTs,
          updatedAt: serverTs,
        },
        { merge: true },
      );
    }

    const membershipRef = tenantRef.collection('memberships').doc(userId);
    const existingMembership = await membershipRef.get();
    const existingMembershipData: Record<string, unknown> =
      existingMembership.data() ?? {};
    const existingStatus = existingMembershipData['status'];
    if (existingMembership.exists) {
      if (
        existingStatus === AccountStatus.SUSPENDED ||
        existingStatus === AccountStatus.LOCKED ||
        existingStatus === AccountStatus.DELETED
      ) {
        rejectedCount += 1;
        errors.push({
          rowNumber,
          email: normalizedEmail,
          reason: `Existing membership is ${existingStatus} and cannot be reactivated`,
        });
        continue;
      }
      if (existingStatus === AccountStatus.ACTIVE) {
        skippedCount += 1;
        continue;
      }
    }

    const membershipCreatedAt: unknown = existingMembership.exists
      ? (existingMembershipData['createdAt'] ?? serverTs)
      : serverTs;

    await membershipRef.set(
      {
        id: userId,
        tenantId: payload.tenantId,
        userId,
        role: row.role,
        status: AccountStatus.INVITED,
        invitedBy: payload.actorId,
        ...(row.department ? { department: row.department } : {}),
        ...(row.batch ? { batch: row.batch } : {}),
        createdAt: membershipCreatedAt,
        updatedAt: serverTs,
      },
      { merge: true },
    );
    importedCount += 1;

    if (payload.sendInvitationEmails && deps.enqueueEmail) {
      await deps.enqueueEmail({
        tenantId: payload.tenantId,
        to: [normalizedEmail],
        subject: `You are invited to ${tenantName} on FUN CODE`,
        text: `Hello ${row.displayName}, you have been invited as ${row.role} for tenant "${tenantName}". Sign in to accept your invitation.`,
        templateKey: 'roster-invitation',
        correlationId: payload.correlationId,
        idempotencyKey: `roster-invite:${payload.tenantId}:${payload.importId}:${normalizedEmail}`,
      });
      emailsEnqueued += 1;
    }
  }

  const summary: RosterImportProcessResult = {
    importId: payload.importId,
    tenantId: payload.tenantId,
    totalRows: rawRows.length,
    importedCount,
    skippedCount,
    rejectedCount,
    emailsEnqueued,
    deduplicated: false,
    errors,
  };

  await importRef.set(
    {
      ...summary,
      actorId: payload.actorId,
      idempotencyKey: payload.idempotencyKey,
      status: 'COMPLETED',
      completedAt: new Date().toISOString(),
      updatedAt: serverTs,
    },
    { merge: true },
  );

  return summary;
}
