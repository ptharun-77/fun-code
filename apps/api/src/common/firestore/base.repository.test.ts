import type { TenantScopedEntity } from '@fun-code/contracts';
import type * as admin from 'firebase-admin';
import { describe, expect, it } from 'vitest';
import {
  BaseRepository,
  type CreateTenantEntityInput,
} from './base.repository';
import {
  EntityNotFoundError,
  InvalidCursorError,
  TenantIsolationError,
} from './firestore.errors';
import type { FirestoreService } from './firestore.service';

interface TestProblemEntity extends TenantScopedEntity {
  title: string;
  difficulty: string;
}

class TestProblemRepository extends BaseRepository<TestProblemEntity> {
  constructor(firestore: FirestoreService) {
    super(firestore, 'problems');
  }
}

const SERVER_TIMESTAMP_SENTINEL = { __isServerTimestamp: true };

interface StoredDoc {
  id: string;
  data: Record<string, unknown>;
}

class InMemoryFirestoreHarness {
  private readonly store = new Map<string, Map<string, Record<string, unknown>>>();
  private sequence = 0;

  private getCollectionMap(name: string): Map<string, Record<string, unknown>> {
    let map = this.store.get(name);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      this.store.set(name, map);
    }
    return map;
  }

  private resolveSentinels(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      if (value === SERVER_TIMESTAMP_SENTINEL) {
        this.sequence += 1;
        out[key] = new Date(1_765_843_200_000 + this.sequence * 1000);
      } else {
        out[key] = value;
      }
    }
    return out;
  }

  createFirestoreService(): FirestoreService {
    const createSnapshot = (
      id: string,
      data: Record<string, unknown> | undefined,
    ): admin.firestore.DocumentSnapshot =>
      ({
        id,
        exists: data !== undefined,
        data: () => (data ? { ...data } : undefined),
      }) as unknown as admin.firestore.DocumentSnapshot;

    const createDocRef = (
      colName: string,
      id: string,
    ): admin.firestore.DocumentReference => {
      const colMap = this.getCollectionMap(colName);
      return {
        id,
        get: () => Promise.resolve(createSnapshot(id, colMap.get(id))),
        set: (payload: Record<string, unknown>) => {
          colMap.set(id, this.resolveSentinels(payload));
          return Promise.resolve();
        },
        update: (payload: Record<string, unknown>) => {
          const existing = colMap.get(id);
          if (!existing) {
            return Promise.reject(new Error('Missing document'));
          }
          colMap.set(id, { ...existing, ...this.resolveSentinels(payload) });
          return Promise.resolve();
        },
        delete: () => {
          colMap.delete(id);
          return Promise.resolve();
        },
      } as unknown as admin.firestore.DocumentReference;
    };

    interface QueryState {
      colName: string;
      wheres: Array<{ field: string; op: string; value: unknown }>;
      orderByField?: string;
      direction?: 'asc' | 'desc';
      startAfterId?: string;
      limitCount?: number;
    }

    const buildQuery = (state: QueryState): admin.firestore.Query =>
      ({
        where: (field: string, op: string, value: unknown) =>
          buildQuery({
            ...state,
            wheres: [...state.wheres, { field, op, value }],
          }),
        orderBy: (field: string, direction: 'asc' | 'desc' = 'asc') =>
          buildQuery({
            ...state,
            orderByField: field,
            direction,
          }),
        startAfter: (snap: admin.firestore.DocumentSnapshot) =>
          buildQuery({
            ...state,
            startAfterId: snap.id,
          }),
        limit: (count: number) =>
          buildQuery({
            ...state,
            limitCount: count,
          }),
        get: () => {
          const colMap = this.getCollectionMap(state.colName);
          let entries: StoredDoc[] = Array.from(colMap.entries()).map(
            ([id, data]) => ({ id, data }),
          );

          for (const cond of state.wheres) {
            entries = entries.filter((entry) => {
              const fieldVal = entry.data[cond.field];
              if (cond.op === '==') {
                return fieldVal === cond.value;
              }
              return true;
            });
          }

          if (state.orderByField) {
            const field = state.orderByField;
            const factor = state.direction === 'desc' ? -1 : 1;
            entries.sort((a, b) => {
              const va = a.data[field];
              const vb = b.data[field];
              const na = va instanceof Date ? va.getTime() : String(va);
              const nb = vb instanceof Date ? vb.getTime() : String(vb);
              if (na < nb) return -1 * factor;
              if (na > nb) return 1 * factor;
              return 0;
            });
          }

          if (state.startAfterId) {
            const idx = entries.findIndex((e) => e.id === state.startAfterId);
            if (idx >= 0) {
              entries = entries.slice(idx + 1);
            }
          }

          if (state.limitCount !== undefined) {
            entries = entries.slice(0, state.limitCount);
          }

          return Promise.resolve({
            docs: entries.map((e) => createSnapshot(e.id, e.data)),
          });
        },
      }) as unknown as admin.firestore.Query;

    const service = {
      collection: (name: string) => {
        const colMap = this.getCollectionMap(name);
        return {
          doc: (id?: string) => {
            const docId = id ?? `auto-${colMap.size + 1}`;
            return createDocRef(name, docId);
          },
          where: (field: string, op: string, value: unknown) =>
            buildQuery({
              colName: name,
              wheres: [{ field, op, value }],
            }),
        };
      },
      serverTimestamp: () => SERVER_TIMESTAMP_SENTINEL,
      runTransaction: async <T>(
        fn: (tx: admin.firestore.Transaction) => Promise<T>,
      ): Promise<T> => {
        const tx = {
          get: (ref: admin.firestore.DocumentReference) => ref.get(),
          update: (
            ref: admin.firestore.DocumentReference,
            data: Record<string, unknown>,
          ) => {
            void ref.update(data);
            return tx;
          },
          delete: (ref: admin.firestore.DocumentReference) => {
            void ref.delete();
            return tx;
          },
        } as unknown as admin.firestore.Transaction;
        return fn(tx);
      },
      normalizeTimestamp: (value: unknown) => {
        if (value instanceof Date) return value.toISOString();
        if (typeof value === 'string') return value;
        return new Date().toISOString();
      },
    };

    return service as unknown as FirestoreService;
  }
}

describe('BaseRepository tenant isolation & pagination', () => {
  it('enforces tenantId on create, strips reserved fields, and blocks cross-tenant reads', async () => {
    const harness = new InMemoryFirestoreHarness();
    const repo = new TestProblemRepository(harness.createFirestoreService());

    const spoofedPayload = {
      title: 'Two Sum',
      difficulty: 'EASY',
      tenantId: 'attacker-tenant',
      id: 'forced-id',
    } as CreateTenantEntityInput<TestProblemEntity>;

    const created = await repo.create('tenant-a', spoofedPayload, 'prob-1');
    expect(created.id).toBe('prob-1');
    expect(created.tenantId).toBe('tenant-a');
    expect(created.createdAt).toBeTruthy();
    expect(created.updatedAt).toBeTruthy();

    const foundOwn = await repo.findById('tenant-a', 'prob-1');
    expect(foundOwn?.title).toBe('Two Sum');

    await expect(repo.findById('tenant-b', 'prob-1')).rejects.toThrow(
      TenantIsolationError,
    );
    await expect(repo.findById('', 'prob-1')).rejects.toThrow(
      TenantIsolationError,
    );
  });

  it('paginates tenant-scoped records with cursor and rejects cross-tenant cursors', async () => {
    const harness = new InMemoryFirestoreHarness();
    const repo = new TestProblemRepository(harness.createFirestoreService());

    await repo.create('tenant-a', { title: 'P1', difficulty: 'EASY' }, 'p1');
    await repo.create('tenant-a', { title: 'P2', difficulty: 'MEDIUM' }, 'p2');
    await repo.create('tenant-a', { title: 'P3', difficulty: 'HARD' }, 'p3');
    await repo.create('tenant-b', { title: 'Other', difficulty: 'EASY' }, 'pb1');

    const page1 = await repo.list('tenant-a', { limit: 2, direction: 'asc' });
    expect(page1.items.map((i) => i.id)).toEqual(['p1', 'p2']);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await repo.list('tenant-a', {
      limit: 2,
      direction: 'asc',
      cursor: page1.nextCursor ?? undefined,
    });
    expect(page2.items.map((i) => i.id)).toEqual(['p3']);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();

    // Using tenant-a's cursor when querying tenant-b must fail tenant isolation
    await expect(
      repo.list('tenant-b', {
        cursor: page1.nextCursor ?? undefined,
      }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(
      repo.list('tenant-a', { cursor: 'not-valid-base64-json' }),
    ).rejects.toThrow(InvalidCursorError);
  });

  it('enforces tenant ownership on update and delete', async () => {
    const harness = new InMemoryFirestoreHarness();
    const repo = new TestProblemRepository(harness.createFirestoreService());

    await repo.create('tenant-a', { title: 'Original', difficulty: 'EASY' }, 'p1');

    await expect(
      repo.update('tenant-b', 'p1', { title: 'Hijacked' }),
    ).rejects.toThrow(TenantIsolationError);

    await expect(repo.delete('tenant-b', 'p1')).rejects.toThrow(
      TenantIsolationError,
    );

    const updated = await repo.update('tenant-a', 'p1', { title: 'Updated' });
    expect(updated.title).toBe('Updated');
    expect(updated.tenantId).toBe('tenant-a');

    await repo.delete('tenant-a', 'p1');
    await expect(repo.findByIdOrThrow('tenant-a', 'p1')).rejects.toThrow(
      EntityNotFoundError,
    );
  });
});
