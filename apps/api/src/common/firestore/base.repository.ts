import type {
  CursorPaginationResult,
  TenantScopedEntity,
} from '@fun-code/contracts';
import type * as admin from 'firebase-admin';
import {
  EntityNotFoundError,
  InvalidCursorError,
  TenantIsolationError,
} from './firestore.errors';
import { FirestoreService } from './firestore.service';

export type OrderDirection = 'asc' | 'desc';

export type WhereOperator = admin.firestore.WhereFilterOp;

export interface RepositoryFilter {
  field: string;
  op: WhereOperator;
  value: unknown;
}

export interface RepositoryListOptions {
  cursor?: string;
  limit?: number;
  orderBy?: string;
  direction?: OrderDirection;
  filters?: RepositoryFilter[];
}

export type CreateTenantEntityInput<T extends TenantScopedEntity> = Omit<
  T,
  'id' | 'tenantId' | 'createdAt' | 'updatedAt'
>;

export type UpdateTenantEntityInput<T extends TenantScopedEntity> = Partial<
  Omit<T, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>
>;

interface EncodedCursorPayload {
  id: string;
}

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 100;

export function encodePaginationCursor(id: string): string {
  const payload: EncodedCursorPayload = { id };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodePaginationCursor(cursor: string): EncodedCursorPayload {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      typeof parsed.id === 'string' &&
      parsed.id.trim().length > 0
    ) {
      return { id: parsed.id };
    }
  } catch {
    throw new InvalidCursorError();
  }
  throw new InvalidCursorError();
}

/**
 * Mandatory tenant-scoped Firestore repository.
 * Every read, list, create, update, and delete operation enforces `tenantId`
 * validation and isolation at the repository boundary.
 */
export abstract class BaseRepository<T extends TenantScopedEntity> {
  protected constructor(
    protected readonly firestore: FirestoreService,
    protected readonly collectionName: string,
  ) {}

  protected assertTenantId(tenantId: string): string {
    const trimmed = tenantId.trim();
    if (!trimmed || trimmed.includes('/')) {
      throw new TenantIsolationError(
        'A valid non-empty tenantId is required for repository operations',
      );
    }
    return trimmed;
  }

  protected assertDocumentId(id: string): string {
    const trimmed = id.trim();
    if (!trimmed || trimmed.includes('/')) {
      throw new EntityNotFoundError(this.collectionName, id);
    }
    return trimmed;
  }

  protected collection(): admin.firestore.CollectionReference {
    return this.firestore.collection(this.collectionName);
  }

  protected assertTenantOwnership(
    expectedTenantId: string,
    rawData: admin.firestore.DocumentData | undefined,
    docId: string,
  ): admin.firestore.DocumentData {
    if (!rawData) {
      throw new EntityNotFoundError(this.collectionName, docId);
    }
    if (rawData['tenantId'] !== expectedTenantId) {
      throw new TenantIsolationError(
        `Cross-tenant access denied for "${this.collectionName}/${docId}"`,
      );
    }
    return rawData;
  }

  protected mapSnapshot(
    expectedTenantId: string,
    snap: admin.firestore.DocumentSnapshot,
  ): T {
    const data = this.assertTenantOwnership(
      expectedTenantId,
      snap.data(),
      snap.id,
    );

    return {
      ...data,
      id: snap.id,
      tenantId: expectedTenantId,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    } as T;
  }

  protected stripReservedWriteFields(input: object): Record<string, unknown> {
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      if (
        key === 'id' ||
        key === 'tenantId' ||
        key === 'createdAt' ||
        key === 'updatedAt' ||
        value === undefined
      ) {
        continue;
      }
      sanitized[key] = value;
    }
    return sanitized;
  }

  async create(
    tenantId: string,
    input: CreateTenantEntityInput<T>,
    explicitId?: string,
  ): Promise<T> {
    const validTenantId = this.assertTenantId(tenantId);
    const col = this.collection();
    const docRef = explicitId
      ? col.doc(this.assertDocumentId(explicitId))
      : col.doc();
    const timestamp = this.firestore.serverTimestamp();
    const sanitized = this.stripReservedWriteFields(input);

    await docRef.set({
      ...sanitized,
      id: docRef.id,
      tenantId: validTenantId,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    const createdSnap = await docRef.get();
    if (!createdSnap.exists) {
      throw new EntityNotFoundError(this.collectionName, docRef.id);
    }
    return this.mapSnapshot(validTenantId, createdSnap);
  }

  async findById(tenantId: string, id: string): Promise<T | null> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocumentId(id);
    const snap = await this.collection().doc(validId).get();

    if (!snap.exists) {
      return null;
    }

    return this.mapSnapshot(validTenantId, snap);
  }

  async findByIdOrThrow(tenantId: string, id: string): Promise<T> {
    const entity = await this.findById(tenantId, id);
    if (!entity) {
      throw new EntityNotFoundError(this.collectionName, id);
    }
    return entity;
  }

  async list(
    tenantId: string,
    options: RepositoryListOptions = {},
  ): Promise<CursorPaginationResult<T>> {
    const validTenantId = this.assertTenantId(tenantId);
    const requestedLimit = options.limit ?? DEFAULT_PAGE_LIMIT;
    const limit = Math.min(Math.max(requestedLimit, 1), MAX_PAGE_LIMIT);
    const orderByField = options.orderBy ?? 'createdAt';
    const direction = options.direction ?? 'desc';

    let query: admin.firestore.Query = this.collection().where(
      'tenantId',
      '==',
      validTenantId,
    );

    for (const filter of options.filters ?? []) {
      if (filter.field === 'tenantId') {
        throw new TenantIsolationError(
          'tenantId filter cannot be overridden by callers',
        );
      }
      query = query.where(filter.field, filter.op, filter.value);
    }

    query = query.orderBy(orderByField, direction);

    if (options.cursor) {
      const decoded = decodePaginationCursor(options.cursor);
      const cursorSnap = await this.collection().doc(decoded.id).get();
      if (!cursorSnap.exists) {
        throw new InvalidCursorError('Cursor target document does not exist');
      }
      this.assertTenantOwnership(
        validTenantId,
        cursorSnap.data(),
        cursorSnap.id,
      );
      query = query.startAfter(cursorSnap);
    }

    const snapshot = await query.limit(limit + 1).get();
    const docs = snapshot.docs;
    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const items = pageDocs.map((docSnap) =>
      this.mapSnapshot(validTenantId, docSnap),
    );
    const lastDoc = pageDocs[pageDocs.length - 1];

    return {
      items,
      nextCursor: hasMore && lastDoc ? encodePaginationCursor(lastDoc.id) : null,
      hasMore,
    };
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateTenantEntityInput<T>,
  ): Promise<T> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocumentId(id);
    const docRef = this.collection().doc(validId);
    const sanitized = this.stripReservedWriteFields(patch);

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new EntityNotFoundError(this.collectionName, validId);
      }
      this.assertTenantOwnership(validTenantId, snap.data(), validId);

      tx.update(docRef, {
        ...sanitized,
        updatedAt: this.firestore.serverTimestamp(),
      });
    });

    const updatedSnap = await docRef.get();
    return this.mapSnapshot(validTenantId, updatedSnap);
  }

  async delete(tenantId: string, id: string): Promise<void> {
    const validTenantId = this.assertTenantId(tenantId);
    const validId = this.assertDocumentId(id);
    const docRef = this.collection().doc(validId);

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new EntityNotFoundError(this.collectionName, validId);
      }
      this.assertTenantOwnership(validTenantId, snap.data(), validId);
      tx.delete(docRef);
    });
  }
}
