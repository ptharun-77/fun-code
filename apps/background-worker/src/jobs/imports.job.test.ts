import { AccountStatus, Role, TenantStatus } from '@fun-code/contracts';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as admin from 'firebase-admin';
import { describe, expect, it, vi } from 'vitest';
import { processRosterImportJob } from './imports.job.js';
import type { PutStorageObjectInput } from '../services/adapters.js';

class InMemoryImportsFirestore {
  public readonly docs = new Map<string, Record<string, unknown>>();
  private txQueue: Promise<void> = Promise.resolve();

  seed(path: string, data: Record<string, unknown>): void {
    this.docs.set(path, { ...data });
  }

  asFirestore(): admin.firestore.Firestore {
    const makeDocRef = (fullPath: string) => ({
      id: fullPath.split('/').at(-1) ?? '',
      path: fullPath,
      get: () =>
        Promise.resolve({
          exists: this.docs.has(fullPath),
          id: fullPath.split('/').at(-1) ?? '',
          data: () => this.docs.get(fullPath),
        }),
      set: (payload: Record<string, unknown>, opts?: { merge?: boolean }) => {
        const existing = opts?.merge ? (this.docs.get(fullPath) ?? {}) : {};
        this.docs.set(fullPath, { ...existing, ...payload });
        return Promise.resolve();
      },
      collection: (subCol: string) => makeCollection(`${fullPath}/${subCol}`),
    });

    const makeQuery = (
      colPath: string,
      filters: Array<{ field: string; value: unknown }>,
      limitCount?: number,
    ) => ({
      where: (field: string, _op: string, value: unknown) =>
        makeQuery(colPath, [...filters, { field, value }], limitCount),
      limit: (n: number) => makeQuery(colPath, filters, n),
      get: () => {
        const prefix = `${colPath}/`;
        let matched = Array.from(this.docs.entries())
          .filter(([key]) => {
            if (!key.startsWith(prefix)) return false;
            return !key.slice(prefix.length).includes('/');
          })
          .filter(([, data]) =>
            filters.every((f) => data[f.field] === f.value),
          )
          .map(([key, data]) => ({
            id: key.slice(prefix.length),
            data: () => data,
          }));
        if (limitCount !== undefined) {
          matched = matched.slice(0, limitCount);
        }
        return Promise.resolve({ docs: matched });
      },
    });

    const makeCollection = (colPath: string) => ({
      doc: (id: string) => makeDocRef(`${colPath}/${id}`),
      where: (field: string, _op: string, value: unknown) =>
        makeQuery(colPath, [{ field, value }]),
    });

    return {
      collection: (name: string) => makeCollection(name),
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
            get: (ref: { path: string }) =>
              Promise.resolve({
                exists: this.docs.has(ref.path),
                id: ref.path.split('/').at(-1) ?? '',
                data: () => this.docs.get(ref.path),
              }),
            set: (
              ref: { path: string },
              payload: Record<string, unknown>,
              opts?: { merge?: boolean },
            ) => {
              const existing = opts?.merge
                ? (this.docs.get(ref.path) ?? {})
                : {};
              this.docs.set(ref.path, { ...existing, ...payload });
              return tx;
            },
          } as unknown as admin.firestore.Transaction;
          return await fn(tx);
        } finally {
          release();
        }
      },
    } as unknown as admin.firestore.Firestore;
  }
}

describe('imports.job (Idempotent Bulk Student CSV Import)', () => {
  it('processes rows in bounded batches, upserts idempotently by registerNo, generates invite tokens, enforces quotas, writes Storage artifacts, and records AuditLog', async () => {
    const store = new InMemoryImportsFirestore();
    store.seed('tenants/mit', { name: 'MIT Engineering', plan: 'spark-free' });

    const periodKey = `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}`;
    store.seed(`tenantUsage/mit_${periodKey}`, {
      activeUsersCount: 248, // spark-free limit is 250 -> only 2 new seats left!
    });

    const storedObjects = new Map<string, PutStorageObjectInput>();
    const storage = {
      putObject: vi.fn((input: PutStorageObjectInput) => {
        storedObjects.set(input.key, input);
        return Promise.resolve({
          key: input.key,
          sizeBytes: input.body.byteLength,
          contentType: input.contentType,
        });
      }),
    };
    const enqueueEmail = vi.fn().mockResolvedValue(undefined);

    const csv1 = [
      'registerNo,email,displayName,batch,section',
      '22CS001,alice@mit.edu,Alice,batch-1,sec-A',
      '22CS002,bob@mit.edu,Bob,batch-1,sec-A',
      '22CS003,carol@mit.edu,Carol Over Quota,batch-1,sec-A',
      '22CS004,bad-email,Malformed,batch-1,sec-A',
    ].join('\n');

    const res1 = await processRosterImportJob(
      {
        importId: 'imp-s2-1',
        tenantId: 'mit',
        actorId: 'cadmin-1',
        actorRole: Role.COLLEGE_ADMIN,
        csvContent: csv1,
        defaultRole: Role.STUDENT,
        batchSize: 2,
        sendInvitationEmails: true,
        correlationId: 'corr-s2-1',
        idempotencyKey: 'idem-s2-1',
      },
      {
        db: store.asFirestore(),
        config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
        storage,
        enqueueEmail,
      },
    );

    expect(res1.totalRows).toBe(4);
    expect(res1.importedCount).toBe(2);
    expect(res1.rejectedCount).toBe(2); // 1 malformed + 1 seat quota exceeded
    expect(res1.emailsEnqueued).toBe(2);
    expect(res1.summaryJsonKey).toBe('tenants/mit/imports/imp-s2-1/summary.json');
    expect(res1.errorCsvKey).toBe('tenants/mit/imports/imp-s2-1/errors.csv');

    // Invite tokens created (hashed in Firestore, raw token sent in email)
    const invitations = Array.from(store.docs.entries()).filter(([k]) =>
      k.startsWith('tenants/mit/invitations/'),
    );
    expect(invitations).toHaveLength(2);
    const firstEmailCall = enqueueEmail.mock.calls[0]?.[0] as
      | { text?: string }
      | undefined;
    expect(firstEmailCall?.text).toContain('invitation token');

    // Downloadable error CSV written to StoragePort
    const errorCsvObj = storedObjects.get('tenants/mit/imports/imp-s2-1/errors.csv');
    expect(errorCsvObj).toBeDefined();
    const errorCsvText = errorCsvObj?.body.toString('utf8') ?? '';
    expect(errorCsvText).toContain('rowNumber,registerNo,email,reason');
    expect(errorCsvText).toContain('Tenant seat quota exceeded');

    // AuditLog written
    const auditLogs = Array.from(store.docs.entries()).filter(([k]) =>
      k.startsWith('auditLogs/'),
    );
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]?.[1]['action']).toBe('ROSTER_IMPORT_COMPLETED');

    // Re-upserting existing registerNo in a new import updates student without consuming a new seat!
    const csv2 = [
      'registerNo,email,displayName,batch,section',
      '22CS001,alice@mit.edu,Alice Updated,batch-1,sec-B',
    ].join('\n');

    const res2 = await processRosterImportJob(
      {
        importId: 'imp-s2-2',
        tenantId: 'mit',
        actorId: 'cadmin-1',
        csvContent: csv2,
        defaultRole: Role.STUDENT,
        sendInvitationEmails: false,
        correlationId: 'corr-s2-2',
        idempotencyKey: 'idem-s2-2',
      },
      {
        db: store.asFirestore(),
        config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
        storage,
      },
    );

    expect(res2.updatedCount).toBe(1);
    expect(res2.rejectedCount).toBe(0);
    const students = Array.from(store.docs.entries()).filter(([k]) =>
      k.startsWith('tenants/mit/students/'),
    );
    expect(students).toHaveLength(2);
    const aliceDoc = students.find(([, v]) => v['registerNo'] === '22CS001')?.[1];
    expect(aliceDoc?.['displayName']).toBe('Alice Updated');
    expect(aliceDoc?.['sectionId']).toBe('sec-B');
    expect(aliceDoc?.['status']).toBe(AccountStatus.INVITED);
  });

  it('rejects missing or suspended/archived tenants without mutating roster state (Defect 3A)', async () => {
    const store = new InMemoryImportsFirestore();
    store.seed('tenants/suspended-t', {
      id: 'suspended-t',
      name: 'Suspended College',
      status: TenantStatus.SUSPENDED,
      plan: 'college-pro',
    });

    const enqueueEmail = vi.fn().mockResolvedValue(undefined);
    const csv = 'registerNo,email,displayName\n22CS001,a@mit.edu,Alice\n';

    await expect(
      processRosterImportJob(
        {
          importId: 'imp-missing-t',
          tenantId: 'nonexistent-t',
          actorId: 'cadmin-1',
          csvContent: csv,
          defaultRole: Role.STUDENT,
          sendInvitationEmails: true,
          correlationId: 'corr-miss',
          idempotencyKey: 'idem-miss',
        },
        {
          db: store.asFirestore(),
          config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
          enqueueEmail,
        },
      ),
    ).rejects.toThrow(/does not exist/);

    await expect(
      processRosterImportJob(
        {
          importId: 'imp-susp-t',
          tenantId: 'suspended-t',
          actorId: 'cadmin-1',
          csvContent: csv,
          defaultRole: Role.STUDENT,
          sendInvitationEmails: true,
          correlationId: 'corr-susp',
          idempotencyKey: 'idem-susp',
        },
        {
          db: store.asFirestore(),
          config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
          enqueueEmail,
        },
      ),
    ).rejects.toThrow(/not active/);

    expect(enqueueEmail).not.toHaveBeenCalled();
    expect(
      Array.from(store.docs.keys()).filter((k) => k.includes('/students/')),
    ).toHaveLength(0);
  });

  it('prevents concurrent duplicate execution of the same importId via PROCESSING lease (Defect 4B)', async () => {
    const store = new InMemoryImportsFirestore();
    store.seed('tenants/mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });

    const enqueueEmail = vi.fn().mockResolvedValue(undefined);
    const csv = [
      'registerNo,email,displayName',
      '22CS001,alice@mit.edu,Alice',
      '22CS002,bob@mit.edu,Bob',
    ].join('\n');

    const payload = {
      importId: 'imp-concurrent-same',
      tenantId: 'mit',
      actorId: 'cadmin-1',
      csvContent: csv,
      defaultRole: Role.STUDENT,
      sendInvitationEmails: true,
      correlationId: 'corr-conc-same',
      idempotencyKey: 'idem-conc-same',
    };

    const [r1, r2] = await Promise.allSettled([
      processRosterImportJob(payload, {
        db: store.asFirestore(),
        config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
        enqueueEmail,
      }),
      processRosterImportJob(payload, {
        db: store.asFirestore(),
        config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
        enqueueEmail,
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(
      /already in progress/,
    );
    expect(enqueueEmail).toHaveBeenCalledTimes(2);
    expect(
      Array.from(store.docs.keys()).filter((k) => k.startsWith('auditLogs/')),
    ).toHaveLength(1);
  });

  it('enforces seat quota atomically across concurrent import jobs (Defect 5A)', async () => {
    const store = new InMemoryImportsFirestore();
    store.seed('tenants/mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'spark-free',
    });

    const periodKey = `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}`;
    store.seed(`tenantUsage/mit_${periodKey}`, {
      id: `mit_${periodKey}`,
      tenantId: 'mit',
      periodKey,
      activeUsersCount: 248, // 2 seats left
    });

    const enqueueEmail = vi.fn().mockResolvedValue(undefined);
    const csvA = [
      'registerNo,email,displayName',
      '22CS101,a1@mit.edu,A1',
      '22CS102,a2@mit.edu,A2',
    ].join('\n');
    const csvB = [
      'registerNo,email,displayName',
      '22CS201,b1@mit.edu,B1',
      '22CS202,b2@mit.edu,B2',
    ].join('\n');

    const [resA, resB] = await Promise.all([
      processRosterImportJob(
        {
          importId: 'imp-quota-a',
          tenantId: 'mit',
          actorId: 'cadmin-1',
          csvContent: csvA,
          defaultRole: Role.STUDENT,
          sendInvitationEmails: true,
          correlationId: 'corr-qa',
          idempotencyKey: 'idem-qa',
        },
        {
          db: store.asFirestore(),
          config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
          enqueueEmail,
        },
      ),
      processRosterImportJob(
        {
          importId: 'imp-quota-b',
          tenantId: 'mit',
          actorId: 'cadmin-1',
          csvContent: csvB,
          defaultRole: Role.STUDENT,
          sendInvitationEmails: true,
          correlationId: 'corr-qb',
          idempotencyKey: 'idem-qb',
        },
        {
          db: store.asFirestore(),
          config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
          enqueueEmail,
        },
      ),
    ]);

    expect(resA.importedCount + resB.importedCount).toBe(2);
    expect(resA.rejectedCount + resB.rejectedCount).toBe(2);
    expect(
      store.docs.get(`tenantUsage/mit_${periodKey}`)?.['activeUsersCount'],
    ).toBe(250);
    expect(enqueueEmail).toHaveBeenCalledTimes(2);
  });

  it('rejects within-CSV duplicate rows into errors.csv instead of overwriting prior row (Defect 8A)', async () => {
    const csvPath = path.resolve(
      __dirname,
      '../../../..',
      'sample-students.csv',
    );
    const csvContent = readFileSync(csvPath, 'utf8');

    const store = new InMemoryImportsFirestore();
    store.seed('tenants/mit', {
      id: 'mit',
      name: 'MIT Engineering',
      status: TenantStatus.ACTIVE,
      plan: 'college-pro',
    });

    const storedObjects = new Map<string, PutStorageObjectInput>();
    const storage = {
      putObject: vi.fn((input: PutStorageObjectInput) => {
        storedObjects.set(input.key, input);
        return Promise.resolve({
          key: input.key,
          sizeBytes: input.body.byteLength,
          contentType: input.contentType,
        });
      }),
    };
    const enqueueEmail = vi.fn().mockResolvedValue(undefined);

    const res = await processRosterImportJob(
      {
        importId: 'imp-sample-8a',
        tenantId: 'mit',
        actorId: 'cadmin-1',
        csvContent,
        defaultRole: Role.STUDENT,
        sendInvitationEmails: true,
        correlationId: 'corr-sample-8a',
        idempotencyKey: 'idem-sample-8a',
      },
      {
        db: store.asFirestore(),
        config: { rosterMaxBytes: 5 * 1024 * 1024, rosterMaxRows: 1000 },
        storage,
        enqueueEmail,
      },
    );

    expect(res.totalRows).toBe(10);
    expect(res.importedCount).toBe(8);
    expect(res.updatedCount).toBe(0);
    expect(res.rejectedCount).toBe(2);
    expect(enqueueEmail).toHaveBeenCalledTimes(8);

    const students = Array.from(store.docs.entries()).filter(([k]) =>
      k.startsWith('tenants/mit/students/'),
    );
    const aarav = students.find(([, v]) => v['registerNo'] === '22CS001')?.[1];
    expect(aarav?.['displayName']).toBe('Aarav Sharma');

    const errorCsvText =
      storedObjects.get('tenants/mit/imports/imp-sample-8a/errors.csv')?.body.toString(
        'utf8',
      ) ?? '';
    expect(errorCsvText).toContain('Duplicate email within CSV file');
    expect(errorCsvText).toContain('invalid-email-address');
  });
});
