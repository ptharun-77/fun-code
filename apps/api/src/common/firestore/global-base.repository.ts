import type { BaseEntity, CursorPaginationResult } from '@fun-code/contracts';
import type * as admin from 'firebase-admin';
import {
  decodePaginationCursor,
  encodePaginationCursor,
  type OrderDirection,
  type RepositoryFilter,
} from './base.repository';
import { EntityNotFoundError, InvalidCursorError } from './firestore.errors';
import { FirestoreService } from './firestore.service';

export interface GlobalListOptions {
  cursor?: string;
  limit?: number;
  orderBy?: string;
  direction?: OrderDirection;
  filters?: RepositoryFilter[];
}

export type CreateGlobalEntityInput<T extends BaseEntity> = Omit<
  T,
  'id' | 'createdAt' | 'updatedAt'
>;

export type UpdateGlobalEntityInput<T extends BaseEntity> = Partial<
  Omit<T, 'id' | 'createdAt' | 'updatedAt'>
>;

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 100;

/**
 * Repository base class exclusively for global (non-tenant-owned) collections
 * such as `users` and `tenants`.
 */
export abstract class GlobalBaseRepository<T extends BaseEntity> {
  protected constructor(
    protected readonly firestore: FirestoreService,
    protected readonly collectionName: string,
  ) {}

  protected collection(): admin.firestore.CollectionReference {
    return this.firestore.collection(this.collectionName);
  }

  protected mapSnapshot(snap: admin.firestore.DocumentSnapshot): T {
    const data = snap.data();
    if (!data) {
      throw new EntityNotFoundError(this.collectionName, snap.id);
    }

    return {
      ...data,
      id: snap.id,
      createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
    } as T;
  }

  protected stripReservedWriteFields(input: object): Record<string, unknown> {
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      if (
        key === 'id' ||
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
    input: CreateGlobalEntityInput<T>,
    explicitId?: string,
  ): Promise<T> {
    const col = this.collection();
    const docRef = explicitId ? col.doc(explicitId) : col.doc();
    const timestamp = this.firestore.serverTimestamp();
    const sanitized = this.stripReservedWriteFields(input);

    await docRef.set({
      ...sanitized,
      id: docRef.id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    const createdSnap = await docRef.get();
    if (!createdSnap.exists) {
      throw new EntityNotFoundError(this.collectionName, docRef.id);
    }
    return this.mapSnapshot(createdSnap);
  }

  async findById(id: string): Promise<T | null> {
    const trimmed = id.trim();
    if (!trimmed || trimmed.includes('/')) {
      return null;
    }
    const snap = await this.collection().doc(trimmed).get();
    if (!snap.exists) {
      return null;
    }
    return this.mapSnapshot(snap);
  }

  async list(
    options: GlobalListOptions = {},
  ): Promise<CursorPaginationResult<T>> {
    const requestedLimit = options.limit ?? DEFAULT_PAGE_LIMIT;
    const limit = Math.min(Math.max(requestedLimit, 1), MAX_PAGE_LIMIT);
    const orderByField = options.orderBy ?? 'createdAt';
    const direction = options.direction ?? 'desc';

    let query: admin.firestore.Query = this.collection();

    for (const filter of options.filters ?? []) {
      query = query.where(filter.field, filter.op, filter.value);
    }

    query = query.orderBy(orderByField, direction);

    if (options.cursor) {
      const decoded = decodePaginationCursor(options.cursor);
      const cursorSnap = await this.collection().doc(decoded.id).get();
      if (!cursorSnap.exists) {
        throw new InvalidCursorError('Cursor target document does not exist');
      }
      query = query.startAfter(cursorSnap);
    }

    const snapshot = await query.limit(limit + 1).get();
    const docs = snapshot.docs;
    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const items = pageDocs.map((docSnap) => this.mapSnapshot(docSnap));
    const lastDoc = pageDocs[pageDocs.length - 1];

    return {
      items,
      nextCursor: hasMore && lastDoc ? encodePaginationCursor(lastDoc.id) : null,
      hasMore,
    };
  }

  async update(id: string, patch: UpdateGlobalEntityInput<T>): Promise<T> {
    const docRef = this.collection().doc(id);
    const sanitized = this.stripReservedWriteFields(patch);

    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new EntityNotFoundError(this.collectionName, id);
      }
      tx.update(docRef, {
        ...sanitized,
        updatedAt: this.firestore.serverTimestamp(),
      });
    });

    const updatedSnap = await docRef.get();
    return this.mapSnapshot(updatedSnap);
  }
}
