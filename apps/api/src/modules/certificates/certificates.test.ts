import type { Role } from '@fun-code/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { QueueService } from '../../queue/queue.service';
import type { AuditLogService } from '../platform-ops/audit-log.service';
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

    const service = new CertificatesService(firestore, audit, queue);

    const cert = await service.generateCertificate('tenant-1', {
      userId: 'private-uid-999',
      studentName: 'Adhiraj',
      collegeName: 'FUN CODE Institute',
      courseName: 'DSA Foundations',
      score: '98%',
      grade: 'A+',
    });

    expect(cert.status).toBe('PENDING');
    expect(cert.certificateId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(addJob).toHaveBeenCalledTimes(1);

    // Newly generated PENDING certificate MUST report PENDING (never ACTIVE)
    const pendingVerify = await service.verifyCertificatePublic(cert.certificateId);
    expect(pendingVerify.status).toBe('PENDING');
    expect(pendingVerify.hasPdf).toBe(false);
    expect('userId' in pendingVerify).toBe(false);
    expect('score' in pendingVerify).toBe(false);

    // Failed PDF render MUST stay PENDING
    docs.set(cert.certificateId, {
      ...(docs.get(cert.certificateId) ?? {}),
      renderStatus: 'FAILED',
      storageKey: `certificates/tenant-1/${cert.certificateId}.pdf`,
    });
    const failedVerify = await service.verifyCertificatePublic(cert.certificateId);
    expect(failedVerify.status).toBe('PENDING');

    // Only ACTIVE + valid storageKey matching certificateId reports ACTIVE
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
    expect('userId' in verified).toBe(false);
    expect('score' in verified).toBe(false);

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
});
