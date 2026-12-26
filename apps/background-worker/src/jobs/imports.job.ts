import {
  AccountStatus,
  type EmailNotificationJobPayload,
  Role,
  TenantStatus,
} from '@fun-code/contracts';
import {
  rosterImportCsvRowSchema,
  rosterImportJobSchema,
} from '@fun-code/validation';
import { parse as parseCsv } from 'csv-parse/sync';
import * as admin from 'firebase-admin';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { BackgroundWorkerConfig } from '../config.js';
import type { BackgroundStorageAdapter } from '../services/adapters.js';

export interface RosterRowError {
  rowNumber: number;
  registerNo?: string;
  email?: string;
  reason: string;
}

export interface RosterImportProcessResult {
  importId: string;
  tenantId: string;
  totalRows: number;
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  rejectedCount: number;
  emailsEnqueued: number;
  deduplicated: boolean;
  summaryJsonKey?: string;
  errorCsvKey?: string;
  auditLogId?: string;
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

const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_IMPORT_LEASE_MS = 5 * 60 * 1000;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const PLAN_ACTIVE_USER_QUOTAS: Record<string, number> = {
  'spark-free': 250,
  'college-pro': 5000,
  enterprise: 50000,
};

export function assertAuthorizedRosterRole(role: Role): void {
  if (PRIVILEGED_ROSTER_ROLES.has(role) || !ALLOWED_ROSTER_ROLES.has(role)) {
    throw new Error(
      `Role "${role}" cannot be granted via CSV roster import`,
    );
  }
}

function getCurrentUsagePeriodKey(now = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function escapeCsvCell(value: string | number | undefined): string {
  const raw = value === undefined ? '' : String(value);
  if (
    raw.includes(',') ||
    raw.includes('"') ||
    raw.includes('\n') ||
    raw.includes('\r')
  ) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function buildErrorReportCsv(errors: readonly RosterRowError[]): string {
  const header = 'rowNumber,registerNo,email,reason';
  const lines = errors.map((err) =>
    [
      escapeCsvCell(err.rowNumber),
      escapeCsvCell(err.registerNo),
      escapeCsvCell(err.email),
      escapeCsvCell(err.reason),
    ].join(','),
  );
  return [header, ...lines].join('\n');
}

const HEADER_ALIAS_MAP: Record<string, string> = {
  registerno: 'registerNo',
  register_no: 'registerNo',
  rollnumber: 'registerNo',
  roll_number: 'registerNo',
  regno: 'registerNo',
  email: 'email',
  displayname: 'displayName',
  display_name: 'displayName',
  name: 'displayName',
  fullname: 'displayName',
  role: 'role',
  department: 'department',
  departmentid: 'department',
  program: 'program',
  programid: 'program',
  academicyear: 'academicYear',
  academic_year: 'academicYear',
  campus: 'campus',
  batch: 'batch',
  batchid: 'batch',
  section: 'section',
  sectionid: 'section',
};

function normalizeCsvRecord(raw: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [rawKey, value] of Object.entries(raw)) {
    const cleanKey = rawKey.trim().toLowerCase().replace(/[\s-]+/g, '');
    const mappedKey = HEADER_ALIAS_MAP[cleanKey] ?? rawKey.trim();
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed !== '') {
        normalized[mappedKey] = trimmed;
      }
    } else if (value !== undefined && value !== null) {
      normalized[mappedKey] = value;
    }
  }
  return normalized;
}

export interface ProcessRosterImportDeps {
  db: admin.firestore.Firestore;
  config: Pick<BackgroundWorkerConfig, 'rosterMaxBytes' | 'rosterMaxRows'>;
  storage?: BackgroundStorageAdapter;
  enqueueEmail?: (payload: EmailNotificationJobPayload) => Promise<void>;
  leaseDurationMs?: number;
  nowMs?: () => number;
}

type ImportLeaseOutcome =
  | { outcome: 'already_completed'; result: RosterImportProcessResult }
  | { outcome: 'in_flight' }
  | {
      outcome: 'acquired';
      leaseOwner: string;
      tenantName: string;
      tenantPlan: string;
    };

type RowTransactionOutcome =
  | { kind: 'rejected'; reason: string }
  | { kind: 'skipped' }
  | { kind: 'imported'; sendEmail: boolean }
  | { kind: 'updated'; sendEmail: boolean };

export async function processRosterImportJob(
  rawPayload: unknown,
  deps: ProcessRosterImportDeps,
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
  const tenantRef = deps.db.collection('tenants').doc(payload.tenantId);
  const tenantImportRef = tenantRef
    .collection('rosterImports')
    .doc(payload.importId);

  const rawRows: unknown[] = parseCsv(payload.csvContent, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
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
  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_IMPORT_LEASE_MS;
  const nowMs = (deps.nowMs ?? (() => Date.now()))();

  const acquisition = await deps.db.runTransaction<ImportLeaseOutcome>(
    async (tx) => {
      const [existingImport, tenantSnap] = await Promise.all([
        tx.get(importRef),
        tx.get(tenantRef),
      ]);

      if (!tenantSnap.exists) {
        throw new Error(`Tenant "${payload.tenantId}" does not exist`);
      }

      const tenantData = tenantSnap.data() ?? {};
      if (
        typeof tenantData['id'] === 'string' &&
        tenantData['id'] !== payload.tenantId
      ) {
        throw new Error(`Tenant mismatch for "${payload.tenantId}"`);
      }

      const rawStatus: unknown = tenantData['status'];
      const activeStatus: string = TenantStatus.ACTIVE;
      const tenantStatus =
        typeof rawStatus === 'string' ? rawStatus : activeStatus;
      if (tenantStatus !== activeStatus) {
        throw new Error(
          `Tenant "${payload.tenantId}" is not active (status: ${tenantStatus})`,
        );
      }

      if (existingImport.exists) {
        const existingData: Record<string, unknown> = existingImport.data() ?? {};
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
            outcome: 'already_completed',
            result: {
              importId: payload.importId,
              tenantId: payload.tenantId,
              totalRows: Number(existingData['totalRows'] ?? 0),
              importedCount: Number(existingData['importedCount'] ?? 0),
              updatedCount: Number(existingData['updatedCount'] ?? 0),
              skippedCount: Number(existingData['skippedCount'] ?? 0),
              rejectedCount: Number(existingData['rejectedCount'] ?? 0),
              emailsEnqueued: Number(existingData['emailsEnqueued'] ?? 0),
              deduplicated: true,
              summaryJsonKey:
                typeof existingData['summaryJsonKey'] === 'string'
                  ? existingData['summaryJsonKey']
                  : undefined,
              errorCsvKey:
                typeof existingData['errorCsvKey'] === 'string'
                  ? existingData['errorCsvKey']
                  : undefined,
              auditLogId:
                typeof existingData['auditLogId'] === 'string'
                  ? existingData['auditLogId']
                  : undefined,
              errors: Array.isArray(existingData['errors'])
                ? (existingData['errors'] as RosterRowError[])
                : [],
            },
          };
        }

        if (existingData['status'] === 'PROCESSING') {
          const leaseExpiresAtMs = existingData['leaseExpiresAtMs'];
          if (typeof leaseExpiresAtMs === 'number' && leaseExpiresAtMs > nowMs) {
            return { outcome: 'in_flight' };
          }
        }
      }

      const leaseOwner = randomUUID();
      const createdAtValue: unknown = existingImport.exists
        ? (existingImport.data()?.['createdAt'] ?? serverTs)
        : serverTs;

      const leaseDoc = {
        id: payload.importId,
        tenantId: payload.tenantId,
        actorId: payload.actorId,
        idempotencyKey: payload.idempotencyKey,
        status: 'PROCESSING',
        leaseOwner,
        leaseExpiresAtMs: nowMs + leaseDurationMs,
        createdAt: createdAtValue,
        updatedAt: serverTs,
      };

      tx.set(importRef, leaseDoc, { merge: true });
      tx.set(tenantImportRef, leaseDoc, { merge: true });

      return {
        outcome: 'acquired',
        leaseOwner,
        tenantName: String(tenantData['name'] ?? payload.tenantId),
        tenantPlan: String(tenantData['plan'] ?? 'spark-free'),
      };
    },
  );

  if (acquisition.outcome === 'already_completed') {
    return acquisition.result;
  }

  if (acquisition.outcome === 'in_flight') {
    throw new Error(
      `Roster import "${payload.importId}" is already in progress`,
    );
  }

  const { leaseOwner, tenantName, tenantPlan } = acquisition;
  const activeUsersLimit =
    payload.activeUsersLimit ?? PLAN_ACTIVE_USER_QUOTAS[tenantPlan] ?? 250;

  const periodKey = getCurrentUsagePeriodKey();
  const usageRef = deps.db
    .collection('tenantUsage')
    .doc(`${payload.tenantId}_${periodKey}`);

  const batchSize = Math.min(
    Math.max(payload.batchSize ?? DEFAULT_BATCH_SIZE, 1),
    200,
  );

  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let rejectedCount = 0;
  let emailsEnqueued = 0;
  const errors: RosterRowError[] = [];
  const seenEmailsInFile = new Set<string>();
  const seenRegistersInFile = new Set<string>();

  try {
    for (let start = 0; start < rawRows.length; start += batchSize) {
      const batchSlice = rawRows.slice(start, start + batchSize);

      for (let offset = 0; offset < batchSlice.length; offset += 1) {
        const index = start + offset;
        const rowNumber = index + 2; // 1-indexed including header
        const rawRow = batchSlice[offset];

        if (typeof rawRow !== 'object' || rawRow === null) {
          rejectedCount += 1;
          errors.push({ rowNumber, reason: 'Malformed CSV row' });
          continue;
        }

        const record = normalizeCsvRecord(rawRow as Record<string, unknown>);
        if (record['role'] === undefined && payload.defaultRole) {
          record['role'] = payload.defaultRole;
        }
        if (typeof record['role'] === 'string') {
          record['role'] = record['role'].toUpperCase();
        }

        const parsed = rosterImportCsvRowSchema.safeParse(record);
        if (!parsed.success) {
          rejectedCount += 1;
          errors.push({
            rowNumber,
            registerNo:
              typeof record['registerNo'] === 'string'
                ? record['registerNo']
                : undefined,
            email:
              typeof record['email'] === 'string' ? record['email'] : undefined,
            reason: parsed.error.issues.map((i) => i.message).join('; '),
          });
          continue;
        }

        const row = parsed.data;
        const normalizedEmail = row.email.toLowerCase();
        const normalizedRegisterNo = row.registerNo?.trim();

        if (
          PRIVILEGED_ROSTER_ROLES.has(row.role) ||
          !ALLOWED_ROSTER_ROLES.has(row.role)
        ) {
          rejectedCount += 1;
          errors.push({
            rowNumber,
            registerNo: normalizedRegisterNo,
            email: normalizedEmail,
            reason: `Unauthorized privileged role "${row.role}" rejected`,
          });
          continue;
        }

        if (seenEmailsInFile.has(normalizedEmail)) {
          rejectedCount += 1;
          errors.push({
            rowNumber,
            registerNo: normalizedRegisterNo,
            email: normalizedEmail,
            reason: 'Duplicate email within CSV file',
          });
          continue;
        }

        const normalizedRegKey = normalizedRegisterNo?.toLowerCase();
        if (normalizedRegKey && seenRegistersInFile.has(normalizedRegKey)) {
          rejectedCount += 1;
          errors.push({
            rowNumber,
            registerNo: normalizedRegisterNo,
            email: normalizedEmail,
            reason: 'Duplicate registerNo within CSV file',
          });
          continue;
        }

        seenEmailsInFile.add(normalizedEmail);
        if (normalizedRegKey) {
          seenRegistersInFile.add(normalizedRegKey);
        }

        // Idempotent external registerNo lookup when registerNo is provided
        const studentDocId = normalizedRegisterNo
          ? `reg_${createHash('sha256')
              .update(normalizedRegisterNo.toLowerCase())
              .digest('hex')
              .slice(0, 20)}`
          : null;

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

        const resolvedBatchId = row.batch ?? payload.defaultBatchId;
        const resolvedSectionId = row.section ?? payload.defaultSectionId;

        const rawInviteToken = randomBytes(24).toString('base64url');
        const inviteTokenHash = createHash('sha256')
          .update(rawInviteToken)
          .digest('hex');
        const inviteExpiresAt = new Date(
          Date.now() + INVITE_TTL_MS,
        ).toISOString();

        const rowOutcome = await deps.db.runTransaction<RowTransactionOutcome>(
          async (tx) => {
            const existingStudentSnap = studentDocId
              ? await tx.get(tenantRef.collection('students').doc(studentDocId))
              : null;

            const existingStudentData: Record<string, unknown> | null =
              existingStudentSnap?.exists
                ? (existingStudentSnap.data() ?? {})
                : null;

            const existingLinkedUserId =
              typeof existingStudentData?.['userId'] === 'string'
                ? existingStudentData['userId']
                : undefined;
            const userId =
              existingLinkedUserId ??
              (existingUser ? existingUser.id : deterministicInvitedUid);

            const membershipRef = tenantRef.collection('memberships').doc(userId);
            const [existingMembership, usageSnap] = await Promise.all([
              tx.get(membershipRef),
              tx.get(usageRef),
            ]);

            const existingMembershipData: Record<string, unknown> =
              existingMembership.data() ?? {};
            const existingStatus = existingMembershipData['status'];

            if (existingMembership.exists) {
              if (
                existingStatus === AccountStatus.SUSPENDED ||
                existingStatus === AccountStatus.LOCKED ||
                existingStatus === AccountStatus.DELETED
              ) {
                return {
                  kind: 'rejected',
                  reason: `Existing membership is ${existingStatus} and cannot be reactivated`,
                };
              }
              if (existingStatus === AccountStatus.ACTIVE && !existingStudentData) {
                return { kind: 'skipped' };
              }
            }

            const isNewSeat = !existingMembership.exists && !existingStudentData;
            const currentActiveUsers = Number(
              usageSnap.data()?.['activeUsersCount'] ?? 0,
            );
            if (isNewSeat && currentActiveUsers + 1 > activeUsersLimit) {
              return {
                kind: 'rejected',
                reason: `Tenant seat quota exceeded (limit: ${activeUsersLimit} activeUsers)`,
              };
            }

            if (!existingUser) {
              tx.set(
                deps.db.collection('users').doc(userId),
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

            if (studentDocId) {
              const studentCreatedAt: unknown =
                existingStudentData !== null
                  ? (existingStudentData['createdAt'] ?? serverTs)
                  : serverTs;
              tx.set(
                tenantRef.collection('students').doc(studentDocId),
                {
                  id: studentDocId,
                  tenantId: payload.tenantId,
                  userId,
                  registerNo: normalizedRegisterNo,
                  email: normalizedEmail,
                  displayName: row.displayName,
                  ...(row.campus ? { campusId: row.campus } : {}),
                  ...(row.department ? { departmentId: row.department } : {}),
                  ...(row.program ? { programId: row.program } : {}),
                  ...(row.academicYear
                    ? { academicYearId: row.academicYear }
                    : {}),
                  ...(resolvedBatchId ? { batchId: resolvedBatchId } : {}),
                  ...(resolvedSectionId ? { sectionId: resolvedSectionId } : {}),
                  status:
                    existingStatus === AccountStatus.ACTIVE
                      ? AccountStatus.ACTIVE
                      : AccountStatus.INVITED,
                  createdAt: studentCreatedAt,
                  updatedAt: serverTs,
                },
                { merge: true },
              );
            }

            // If student is already active and matched by registerNo, upsert academic metadata without resetting status
            if (existingStatus === AccountStatus.ACTIVE && existingStudentData) {
              tx.set(
                membershipRef,
                {
                  ...(row.department ? { department: row.department } : {}),
                  ...(resolvedBatchId ? { batch: resolvedBatchId } : {}),
                  ...(resolvedSectionId ? { section: resolvedSectionId } : {}),
                  ...(normalizedRegisterNo
                    ? { registerNo: normalizedRegisterNo }
                    : {}),
                  updatedAt: serverTs,
                },
                { merge: true },
              );
              return { kind: 'updated', sendEmail: false };
            }

            // Persist only SHA-256 hash of invite token
            tx.set(
              tenantRef.collection('invitations').doc(inviteTokenHash),
              {
                id: inviteTokenHash,
                tenantId: payload.tenantId,
                userId,
                email: normalizedEmail,
                ...(normalizedRegisterNo
                  ? { registerNo: normalizedRegisterNo }
                  : {}),
                role: row.role,
                tokenHash: inviteTokenHash,
                status: 'PENDING',
                expiresAt: inviteExpiresAt,
                importId: payload.importId,
                createdAt: serverTs,
                updatedAt: serverTs,
              },
              { merge: true },
            );

            const membershipCreatedAt: unknown = existingMembership.exists
              ? (existingMembershipData['createdAt'] ?? serverTs)
              : serverTs;

            tx.set(
              membershipRef,
              {
                id: userId,
                tenantId: payload.tenantId,
                userId,
                email: normalizedEmail,
                displayName: row.displayName,
                role: row.role,
                status: AccountStatus.INVITED,
                invitedBy: payload.actorId,
                inviteTokenHash,
                inviteExpiresAt,
                ...(normalizedRegisterNo
                  ? { registerNo: normalizedRegisterNo }
                  : {}),
                ...(row.department ? { department: row.department } : {}),
                ...(resolvedBatchId ? { batch: resolvedBatchId } : {}),
                ...(resolvedSectionId ? { section: resolvedSectionId } : {}),
                createdAt: membershipCreatedAt,
                updatedAt: serverTs,
              },
              { merge: true },
            );

            if (isNewSeat) {
              tx.set(
                usageRef,
                {
                  id: `${payload.tenantId}_${periodKey}`,
                  tenantId: payload.tenantId,
                  periodKey,
                  activeUsersCount: currentActiveUsers + 1,
                  updatedAt: serverTs,
                },
                { merge: true },
              );
            }

            return {
              kind: existingStudentData ? 'updated' : 'imported',
              sendEmail: true,
            };
          },
        );

        if (rowOutcome.kind === 'rejected') {
          rejectedCount += 1;
          errors.push({
            rowNumber,
            registerNo: normalizedRegisterNo,
            email: normalizedEmail,
            reason: rowOutcome.reason,
          });
          continue;
        }

        if (rowOutcome.kind === 'skipped') {
          skippedCount += 1;
          continue;
        }

        if (rowOutcome.kind === 'updated') {
          updatedCount += 1;
        } else {
          importedCount += 1;
        }

        if (rowOutcome.sendEmail && payload.sendInvitationEmails && deps.enqueueEmail) {
          await deps.enqueueEmail({
            tenantId: payload.tenantId,
            to: [normalizedEmail],
            subject: `You are invited to ${tenantName} on FUN CODE`,
            text: `Hello ${row.displayName}, you have been invited as ${row.role} for tenant "${tenantName}". Use invitation token "${rawInviteToken}" (valid until ${inviteExpiresAt}) when signing in to accept your invitation.`,
            templateKey: 'roster-invitation',
            correlationId: payload.correlationId,
            idempotencyKey: `roster-invite:${payload.tenantId}:${payload.importId}:${normalizedEmail}`,
          });
          emailsEnqueued += 1;
        }
      }
    }

    let summaryJsonKey: string | undefined;
    let errorCsvKey: string | undefined;

    if (deps.storage) {
      summaryJsonKey = `tenants/${payload.tenantId}/imports/${payload.importId}/summary.json`;
      errorCsvKey = `tenants/${payload.tenantId}/imports/${payload.importId}/errors.csv`;

      const summaryDoc = {
        importId: payload.importId,
        tenantId: payload.tenantId,
        totalRows: rawRows.length,
        importedCount,
        updatedCount,
        skippedCount,
        rejectedCount,
        emailsEnqueued,
        completedAt: new Date().toISOString(),
        errors,
      };

      await Promise.all([
        deps.storage.putObject({
          key: summaryJsonKey,
          body: Buffer.from(JSON.stringify(summaryDoc, null, 2), 'utf8'),
          contentType: 'application/json',
        }),
        deps.storage.putObject({
          key: errorCsvKey,
          body: Buffer.from(buildErrorReportCsv(errors), 'utf8'),
          contentType: 'text/csv',
        }),
      ]);
    }

    const auditLogId = `audit_${randomUUID()}`;
    const occurredAt = new Date().toISOString();
    await deps.db
      .collection('auditLogs')
      .doc(auditLogId)
      .set({
        id: auditLogId,
        tenantId: payload.tenantId,
        actorId: payload.actorId,
        actorRole: payload.actorRole ?? Role.COLLEGE_ADMIN,
        action: 'ROSTER_IMPORT_COMPLETED',
        targetType: 'rosterImport',
        targetId: payload.importId,
        changes: {
          totalRows: rawRows.length,
          importedCount,
          updatedCount,
          skippedCount,
          rejectedCount,
          emailsEnqueued,
          summaryJsonKey,
          errorCsvKey,
        },
        occurredAt,
        createdAt: serverTs,
        updatedAt: serverTs,
      });

    const summary: RosterImportProcessResult = {
      importId: payload.importId,
      tenantId: payload.tenantId,
      totalRows: rawRows.length,
      importedCount,
      updatedCount,
      skippedCount,
      rejectedCount,
      emailsEnqueued,
      deduplicated: false,
      ...(summaryJsonKey ? { summaryJsonKey } : {}),
      ...(errorCsvKey ? { errorCsvKey } : {}),
      auditLogId,
      errors,
    };

    const completedDoc = {
      ...summary,
      actorId: payload.actorId,
      idempotencyKey: payload.idempotencyKey,
      status: 'COMPLETED',
      leaseOwner,
      completedAt: occurredAt,
      updatedAt: serverTs,
    };

    await deps.db.runTransaction(async (tx) => {
      const currentSnap = await tx.get(importRef);
      const currentData = currentSnap.data() ?? {};
      if (currentData['leaseOwner'] !== leaseOwner) {
        throw new Error(
          `Lost processing lease for roster import "${payload.importId}"`,
        );
      }
      tx.set(importRef, completedDoc, { merge: true });
      tx.set(tenantImportRef, completedDoc, { merge: true });
    });

    return summary;
  } catch (err) {
    try {
      await deps.db.runTransaction(async (tx) => {
        const currentSnap = await tx.get(importRef);
        const currentData = currentSnap.data() ?? {};
        if (
          currentSnap.exists &&
          currentData['leaseOwner'] === leaseOwner &&
          currentData['status'] === 'PROCESSING'
        ) {
          const failurePatch = {
            status: 'FAILED',
            leaseExpiresAtMs: 0,
            updatedAt: serverTs,
          };
          tx.set(importRef, failurePatch, { merge: true });
          tx.set(tenantImportRef, failurePatch, { merge: true });
        }
      });
    } catch {
      // Preserve original processing failure
    }
    throw err;
  }
}
