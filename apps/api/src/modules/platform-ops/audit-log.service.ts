import {
  type AuditLog,
  type CursorPaginationResult,
  Role,
} from '@fun-code/contracts';
import { BadRequestException, Injectable } from '@nestjs/common';
import type * as admin from 'firebase-admin';
import {
  decodePaginationCursor,
  encodePaginationCursor,
} from '../../common/firestore/base.repository';
import { InvalidCursorError } from '../../common/firestore/firestore.errors';
import { FirestoreService } from '../../common/firestore/firestore.service';

export interface RecordAuditLogInput {
  tenantId: string;
  actorId: string;
  actorRole: Role;
  action: string;
  targetType: string;
  targetId: string;
  ipAddress?: string;
  userAgent?: string;
  changes?: Record<string, unknown>;
}

export interface RecordEmergencyAccessInput {
  tenantId: string;
  actorId: string;
  reason: string;
  ttlMinutes: number;
  ipAddress?: string;
  userAgent?: string;
}

export interface ListAuditLogsOptions {
  tenantId?: string;
  cursor?: string;
  limit?: number;
}

const MAX_EMERGENCY_TTL_MINUTES = 120;

/**
 * Immutable audit trail service writing append-only records to `auditLogs/{auditId}`.
 * Deliberately exposes no update or delete operations.
 */
@Injectable()
export class AuditLogService {
  private readonly collectionName = 'auditLogs';

  constructor(private readonly firestore: FirestoreService) {}

  async record(input: RecordAuditLogInput): Promise<AuditLog> {
    const col = this.firestore.collection(this.collectionName);
    const docRef = col.doc();
    const occurredAt = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const payload: Record<string, unknown> = {
      id: docRef.id,
      tenantId: input.tenantId,
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      occurredAt,
      createdAt: serverTs,
      updatedAt: serverTs,
    };

    if (input.ipAddress !== undefined) {
      payload['ipAddress'] = input.ipAddress;
    }
    if (input.userAgent !== undefined) {
      payload['userAgent'] = input.userAgent;
    }
    if (input.changes !== undefined) {
      payload['changes'] = input.changes;
    }

    await docRef.set(payload);

    return {
      id: docRef.id,
      tenantId: input.tenantId,
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      changes: input.changes,
      occurredAt,
      createdAt: occurredAt,
      updatedAt: occurredAt,
    };
  }

  async recordEmergencyAccess(
    input: RecordEmergencyAccessInput,
  ): Promise<AuditLog> {
    const trimmedReason = input.reason.trim();
    if (trimmedReason.length < 10) {
      throw new BadRequestException({
        code: 'EMERGENCY_REASON_REQUIRED',
        message:
          'Emergency Super Admin access requires a reason of at least 10 characters',
      });
    }

    if (
      !Number.isFinite(input.ttlMinutes) ||
      input.ttlMinutes < 1 ||
      input.ttlMinutes > MAX_EMERGENCY_TTL_MINUTES
    ) {
      throw new BadRequestException({
        code: 'EMERGENCY_TTL_INVALID',
        message: `Emergency Super Admin access TTL must be between 1 and ${MAX_EMERGENCY_TTL_MINUTES} minutes`,
      });
    }

    const expiresAt = new Date(
      Date.now() + input.ttlMinutes * 60_000,
    ).toISOString();

    return this.record({
      tenantId: input.tenantId,
      actorId: input.actorId,
      actorRole: Role.SUPER_ADMIN,
      action: 'EMERGENCY_SUPER_ADMIN_ACCESS',
      targetType: 'tenant',
      targetId: input.tenantId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      changes: {
        reason: trimmedReason,
        ttlMinutes: input.ttlMinutes,
        expiresAt,
      },
    });
  }

  async list(
    options: ListAuditLogsOptions = {},
  ): Promise<CursorPaginationResult<AuditLog>> {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
    const col = this.firestore.collection(this.collectionName);

    let query: admin.firestore.Query = col;
    if (options.tenantId) {
      query = query.where('tenantId', '==', options.tenantId);
    }
    query = query.orderBy('occurredAt', 'desc');

    if (options.cursor) {
      const decoded = decodePaginationCursor(options.cursor);
      const cursorSnap = await col.doc(decoded.id).get();
      if (!cursorSnap.exists) {
        throw new InvalidCursorError('Audit log cursor target does not exist');
      }
      if (
        options.tenantId &&
        cursorSnap.data()?.['tenantId'] !== options.tenantId
      ) {
        throw new InvalidCursorError(
          'Audit log cursor does not belong to requested tenant',
        );
      }
      query = query.startAfter(cursorSnap);
    }

    const snap = await query.limit(limit + 1).get();
    const docs = snap.docs;
    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;

    const items: AuditLog[] = pageDocs.map((docSnap) => {
      const data = docSnap.data();
      return {
        ...data,
        id: docSnap.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
      } as AuditLog;
    });

    const lastDoc = pageDocs[pageDocs.length - 1];
    return {
      items,
      nextCursor: hasMore && lastDoc ? encodePaginationCursor(lastDoc.id) : null,
      hasMore,
    };
  }
}
