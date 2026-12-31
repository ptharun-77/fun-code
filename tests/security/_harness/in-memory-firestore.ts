import type * as admin from 'firebase-admin';
import type { FirestoreService } from '../../../apps/api/src/common/firestore/firestore.service';

export class InMemorySecurityFirestore {
  private readonly cols = new Map<string, Map<string, Record<string, unknown>>>();
  private seq = 0;
  private txQueue: Promise<void> = Promise.resolve();

  private getMap(colPath: string): Map<string, Record<string, unknown>> {
    let map = this.cols.get(colPath);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      this.cols.set(colPath, map);
    }
    return map;
  }

  seed(colPath: string, id: string, data: Record<string, unknown>): void {
    this.getMap(colPath).set(id, structuredClone(data));
  }

  getDoc(colPath: string, id: string): Record<string, unknown> | undefined {
    const val = this.getMap(colPath).get(id);
    return val ? structuredClone(val) : undefined;
  }

  listDocs(colPath: string): Array<{ id: string; data: Record<string, unknown> }> {
    return Array.from(this.getMap(colPath).entries()).map(([id, data]) => ({
      id,
      data: structuredClone(data),
    }));
  }

  asFirestoreService(): FirestoreService {
    const resolveTimestamp = (value: unknown): unknown => {
      if (value === '__SERVER_TS__') {
        return new Date().toISOString();
      }
      if (Array.isArray(value)) {
        return value.map((item) => resolveTimestamp(item));
      }
      if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          out[k] = resolveTimestamp(v);
        }
        return out;
      }
      return value;
    };

    const makeQueryForEntries = (
      getEntries: () => Array<[string, Record<string, unknown>]>,
      filters: Array<{ field: string; op: string; value: unknown }>,
      orderField?: string,
      orderDir: 'asc' | 'desc' = 'asc',
      maxLimit?: number,
      afterDocId?: string,
    ): admin.firestore.Query =>
      ({
        where: (field: string, op: string, value: unknown) =>
          makeQueryForEntries(
            getEntries,
            [...filters, { field, op, value }],
            orderField,
            orderDir,
            maxLimit,
            afterDocId,
          ),
        orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') =>
          makeQueryForEntries(getEntries, filters, field, dir, maxLimit, afterDocId),
        limit: (count: number) =>
          makeQueryForEntries(
            getEntries,
            filters,
            orderField,
            orderDir,
            count,
            afterDocId,
          ),
        startAfter: (cursorDoc: { id?: string } | unknown) =>
          makeQueryForEntries(
            getEntries,
            filters,
            orderField,
            orderDir,
            maxLimit,
            typeof cursorDoc === 'object' &&
              cursorDoc !== null &&
              'id' in cursorDoc
              ? String((cursorDoc as { id: string }).id)
              : typeof cursorDoc === 'string'
                ? cursorDoc
                : undefined,
          ),
        get: () => {
          let entries = getEntries().filter(([, doc]) =>
            filters.every((f) => {
              const candidate = doc[f.field];
              if (f.op === '==') {
                return candidate === f.value;
              }
              if (f.op === 'in' && Array.isArray(f.value)) {
                return f.value.includes(candidate);
              }
              return false;
            }),
          );

          if (orderField) {
            entries.sort(([, a], [, b]) => {
              const av = String(a[orderField] ?? '');
              const bv = String(b[orderField] ?? '');
              return orderDir === 'desc'
                ? bv.localeCompare(av)
                : av.localeCompare(bv);
            });
          }

          if (afterDocId) {
            const idx = entries.findIndex(([id]) => id === afterDocId);
            if (idx >= 0) {
              entries = entries.slice(idx + 1);
            }
          }

          if (typeof maxLimit === 'number') {
            entries = entries.slice(0, maxLimit);
          }

          const docs = entries.map(([id, data]) => ({
            id,
            exists: true,
            data: () => structuredClone(data),
          }));
          return Promise.resolve({
            docs,
            empty: docs.length === 0,
            size: docs.length,
          });
        },
      }) as unknown as admin.firestore.Query;

    const makeCol = (colPath: string): admin.firestore.CollectionReference => {
      const map = this.getMap(colPath);
      const makeDoc = (docId: string): admin.firestore.DocumentReference =>
        ({
          id: docId,
          path: `${colPath}/${docId}`,
          collection: (sub: string) => makeCol(`${colPath}/${docId}/${sub}`),
          get: () =>
            Promise.resolve({
              exists: map.has(docId),
              id: docId,
              data: () => {
                const raw = map.get(docId);
                return raw ? structuredClone(raw) : undefined;
              },
            }),
          set: (
            payload: Record<string, unknown>,
            opts?: { merge?: boolean },
          ) => {
            const normalized = resolveTimestamp(payload) as Record<
              string,
              unknown
            >;
            const prev = opts?.merge ? (map.get(docId) ?? {}) : {};
            map.set(docId, structuredClone({ ...prev, ...normalized }));
            return Promise.resolve();
          },
          update: (patch: Record<string, unknown>) => {
            if (!map.has(docId)) {
              return Promise.reject(new Error(`Doc not found: ${colPath}/${docId}`));
            }
            const prev = map.get(docId) ?? {};
            const normalized = resolveTimestamp(patch) as Record<
              string,
              unknown
            >;
            map.set(docId, structuredClone({ ...prev, ...normalized }));
            return Promise.resolve();
          },
          delete: () => {
            map.delete(docId);
            return Promise.resolve();
          },
        }) as unknown as admin.firestore.DocumentReference;

      const getEntries = () => Array.from(map.entries());

      return {
        doc: (id?: string) => {
          const resolvedId = id ?? `doc-${++this.seq}`;
          return makeDoc(resolvedId);
        },
        where: (field: string, op: string, value: unknown) =>
          makeQueryForEntries(getEntries, [{ field, op, value }]),
        orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') =>
          makeQueryForEntries(getEntries, [], field, dir),
        limit: (count: number) =>
          makeQueryForEntries(getEntries, [], undefined, 'asc', count),
        get: () => makeQueryForEntries(getEntries, []).get(),
      } as unknown as admin.firestore.CollectionReference;
    };

    const makeCollectionGroup = (collectionId: string): admin.firestore.Query =>
      makeQueryForEntries(() => {
        const collected: Array<[string, Record<string, unknown>]> = [];
        for (const [colPath, colMap] of this.cols.entries()) {
          if (colPath === collectionId || colPath.endsWith(`/${collectionId}`)) {
            for (const entry of colMap.entries()) {
              collected.push(entry);
            }
          }
        }
        return collected;
      }, []);

    const dbStub = {
      collection: (name: string) => makeCol(name),
      collectionGroup: (collectionId: string) => makeCollectionGroup(collectionId),
    } as unknown as admin.firestore.Firestore;

    const instance: Partial<FirestoreService> = {
      getDb: () => dbStub,
      collection: (name: string) => makeCol(name),
      serverTimestamp: () => '__SERVER_TS__' as unknown as admin.firestore.FieldValue,
      normalizeTimestamp: (val: unknown) =>
        typeof val === 'string' && val !== '__SERVER_TS__'
          ? val
          : new Date().toISOString(),
      runTransaction: async <T>(
        fn: (tx: admin.firestore.Transaction) => Promise<T>,
      ): Promise<T> => {
        const prev = this.txQueue;
        let release!: () => void;
        this.txQueue = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        try {
          const tx = {
            get: (ref: admin.firestore.DocumentReference) => ref.get(),
            set: (
              ref: admin.firestore.DocumentReference,
              data: Record<string, unknown>,
              opts?: admin.firestore.SetOptions,
            ) => (opts ? ref.set(data, opts) : ref.set(data)),
            update: (
              ref: admin.firestore.DocumentReference,
              patch: Record<string, unknown>,
            ) => ref.update(patch),
            delete: (ref: admin.firestore.DocumentReference) => ref.delete(),
          } as unknown as admin.firestore.Transaction;
          return await fn(tx);
        } finally {
          release();
        }
      },
    };

    return instance as FirestoreService;
  }
}
