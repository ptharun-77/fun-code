import type { Role } from '@fun-code/contracts';
import type { Response } from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import { LocalStorageAdapter } from '../../common/ports/local-storage.adapter';
import type { QueueService } from '../../queue/queue.service';
import type { AuditLogService } from '../platform-ops/audit-log.service';
import { CertificatesController } from './certificates.controller';
import { CertificatesService } from './certificates.service';

describe('CertificatesService', () => {
  it('generates UUIDv4 certificate, writes PENDING, and enqueues BullMQ job', async () => {
    const docs = new Map<string, Record<string, unknown>>();
    const addJob = vi.fn(() => Promise.resolve({ id: 'job-1' }));

    const firestore = {
      collection: () => ({
        doc: (id: string) => ({
          id,
          set: vi.fn((data: Record<string, unknown>) => {
            docs.set(id, { ...(docs.get(id) ?? {}), ...data });
            return Promise.resolve();
          }),
          get: vi.fn(() =>
            Promise.resolve({
              exists: docs.has(id),
              id,
              data: () => docs.get(id),
            }),
          ),
        }),
      }),
      serverTimestamp: () => 'TS',
    } as unknown as FirestoreService;

    const recordAudit = vi.fn(() => Promise.resolve({}));
    const audit = { record: recordAudit } as unknown as AuditLogService;
    const queue = {
      certificatesPdfQueue: { add: addJob },
    } as unknown as QueueService;

    const storage = {
      getObject: vi.fn(() => Promise.resolve(Buffer.from('%PDF-test'))),
    };
    const service = new CertificatesService(
      firestore,
      audit,
      queue,
      storage as unknown as import('../../common/ports/storage.port').StoragePort,
    );

    const cert = await service.generateCertificate('tenant-1', {
      userId: 'private-uid-999',
      studentName: 'Adhiraj',
      collegeName: 'FUN CODE Institute',
      courseName: 'DSA Foundations',
      score: '98%',
      grade: 'A+',
    });

    expect(cert.status).toBe('PENDING');
    expect(cert.verificationUrl).toBe(
      `/certificates/verify/${cert.certificateId}`,
    );
    expect(cert.certificateId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(addJob).toHaveBeenCalledTimes(1);

    // Newly generated PENDING certificate MUST report PENDING (never ACTIVE) and have no downloadUrl
    const pendingVerify = await service.verifyCertificatePublic(cert.certificateId);
    expect(pendingVerify.status).toBe('PENDING');
    expect(pendingVerify.hasPdf).toBe(false);
    expect(pendingVerify.downloadUrl).toBeUndefined();
    expect('storageKey' in pendingVerify).toBe(false);
    expect('userId' in pendingVerify).toBe(false);
    expect('score' in pendingVerify).toBe(false);
    await expect(
      service.getPublicCertificatePdf(cert.certificateId),
    ).rejects.toThrow();

    // Failed PDF render MUST stay PENDING
    docs.set(cert.certificateId, {
      ...(docs.get(cert.certificateId) ?? {}),
      renderStatus: 'FAILED',
      storageKey: `certificates/tenant-1/${cert.certificateId}.pdf`,
    });
    const failedVerify = await service.verifyCertificatePublic(cert.certificateId);
    expect(failedVerify.status).toBe('PENDING');

    // Negative tests: reject wrong tenant, path traversal, wrong prefix, wrong extension, and substring spoofing
    const invalidStorageKeys = [
      `certificates/other-tenant/${cert.certificateId}.pdf`,
      `certificates/tenant-1/../other-tenant/${cert.certificateId}.pdf`,
      `other-prefix/tenant-1/${cert.certificateId}.pdf`,
      `certificates/tenant-1/${cert.certificateId}.txt`,
      `certificates/tenant-1/${cert.certificateId}-spoofed.pdf`,
      `/certificates/tenant-1/${cert.certificateId}.pdf`,
    ];
    for (const badKey of invalidStorageKeys) {
      docs.set(cert.certificateId, {
        ...(docs.get(cert.certificateId) ?? {}),
        status: 'ACTIVE',
        renderStatus: 'COMPLETED',
        storageKey: badKey,
      });
      const check = await service.verifyCertificatePublic(cert.certificateId);
      expect(check.hasPdf).toBe(false);
      expect(check.status).toBe('PENDING');
      expect(check.downloadUrl).toBeUndefined();
      await expect(
        service.getPublicCertificatePdf(cert.certificateId),
      ).rejects.toThrow();
    }

    // Only ACTIVE + exact tenant-scoped storageKey `certificates/{tenantId}/{certificateId}.pdf` reports ACTIVE
    docs.set(cert.certificateId, {
      ...(docs.get(cert.certificateId) ?? {}),
      status: 'ACTIVE',
      renderStatus: 'COMPLETED',
      storageKey: `certificates/tenant-1/${cert.certificateId}.pdf`,
    });
    const verified = await service.verifyCertificatePublic(cert.certificateId);
    expect(verified.studentName).toBe('Adhiraj');
    expect(verified.status).toBe('ACTIVE');
    expect(verified.hasPdf).toBe(true);
    expect(verified.verificationUrl).toBe(
      `/certificates/verify/${cert.certificateId}`,
    );
    expect(verified.downloadUrl).toBe(
      `/api/v1/certificates/verify/${encodeURIComponent(cert.certificateId)}/pdf`,
    );
    expect('storageKey' in verified).toBe(false);
    expect('userId' in verified).toBe(false);
    expect('score' in verified).toBe(false);

    const pdf = await service.getPublicCertificatePdf(cert.certificateId);
    expect(pdf.buffer.toString()).toBe('%PDF-test');
    expect(pdf.filename).toBe(`certificate-${cert.certificateId}.pdf`);

    // Invalid certificate ID rejected
    await expect(service.verifyCertificatePublic('bad/id')).rejects.toThrow();

    // Missing certificate ID throws NotFound
    await expect(
      service.verifyCertificatePublic('00000000-0000-4000-8000-000000000000'),
    ).rejects.toThrow();

    // Admin revoke logs immutable audit entry and flips public status to REVOKED
    const adminRole: Role = 'COLLEGE_ADMIN' as unknown as Role;
    const revoked = await service.revokeCertificate(
      'tenant-1',
      {
        uid: 'admin-1',
        email: 'admin@funcode.local',
        displayName: 'Admin',
        accountStatus: 'ACTIVE' as never,
      },
      adminRole,
      cert.certificateId,
      { reason: 'Issued in error during test' },
    );
    expect(revoked.status).toBe('REVOKED');
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CERTIFICATE_REVOKED',
        targetId: cert.certificateId,
      }),
    );

    const afterRevoke = await service.verifyCertificatePublic(cert.certificateId);
    expect(afterRevoke.status).toBe('REVOKED');
  });

  it('streams ACTIVE certificate PDF through CertificatesController + LocalStorageAdapter and rejects invalid paths', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'funcode-cert-test-'));
    try {
      const storage = new LocalStorageAdapter(tmpDir);
      const certId = '11111111-2222-4333-8444-555555555555';
      const tenantId = 'tenant-alpha';
      const validKey = `certificates/${tenantId}/${certId}.pdf`;
      const pdfBytes = Buffer.from('%PDF-1.4\n%real-test');
      await storage.putObject({
        key: validKey,
        body: pdfBytes,
        contentType: 'application/pdf',
      });

      const docs = new Map<string, Record<string, unknown>>([
        [
          certId,
          {
            id: certId,
            certificateId: certId,
            tenantId,
            studentName: 'Adhiraj',
            collegeName: 'FUN CODE Institute',
            courseName: 'DSA Foundations',
            issuedAt: '2026-12-26T00:00:00Z',
            status: 'ACTIVE',
            renderStatus: 'COMPLETED',
            storageKey: validKey,
          },
        ],
      ]);

      const firestore = {
        collection: () => ({
          doc: (id: string) => ({
            id,
            get: vi.fn(() =>
              Promise.resolve({
                exists: docs.has(id),
                id,
                data: () => docs.get(id),
              }),
            ),
          }),
        }),
      } as unknown as FirestoreService;

      const audit = { record: vi.fn(() => Promise.resolve({})) } as unknown as AuditLogService;
      const service = new CertificatesService(firestore, audit, undefined, storage);
      const controller = new CertificatesController(service);

      const headers = new Map<string, string>();
      let sentBody: unknown;
      const res = {
        setHeader: (k: string, v: string) => {
          headers.set(k, v);
        },
        send: (body: unknown) => {
          sentBody = body;
        },
      } as unknown as Response;

      await controller.downloadPublicPdf(certId, res);
      expect(headers.get('Content-Type')).toBe('application/pdf');
      expect(headers.get('Content-Disposition')).toBe(
        `attachment; filename="certificate-${certId}.pdf"`,
      );
      expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(Buffer.isBuffer(sentBody)).toBe(true);
      expect((sentBody as Buffer).equals(pdfBytes)).toBe(true);

      // Corrupt storageKey to another tenant -> must reject
      docs.set(certId, {
        ...docs.get(certId),
        storageKey: `certificates/other-tenant/${certId}.pdf`,
      });
      await expect(controller.downloadPublicPdf(certId, res)).rejects.toThrow();
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
