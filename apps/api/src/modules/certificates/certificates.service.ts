import { Role } from '@fun-code/contracts';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { FirestoreService } from '../../common/firestore/firestore.service';
import {
  STORAGE_PORT,
  type StoragePort,
} from '../../common/ports/storage.port';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { QueueService } from '../../queue/queue.service';
import { AuditLogService } from '../platform-ops/audit-log.service';
import type {
  CertificateTemplateInput,
  GenerateCertificateInput,
  RevokeCertificateInput,
  UpdateCertificateTemplateInput,
} from './certificates.schemas';

export type CertificateStatus = 'PENDING' | 'ACTIVE' | 'REVOKED' | 'EXPIRED';

export interface CertificateTemplateRecord extends CertificateTemplateInput {
  id: string;
  tenantId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CertificateRecord {
  id: string;
  certificateId: string;
  tenantId: string;
  userId: string;
  templateId?: string;
  studentName: string;
  collegeName: string;
  courseName: string;
  score?: string;
  grade?: string;
  status: CertificateStatus;
  verificationUrl: string;
  storageKey?: string;
  revokeReason?: string;
  issuedAt: string;
  expiresAt?: string;
  revokedAt?: string;
}

/**
 * Strictly public verification payload — NEVER contains private student data
 * (no email, userId, phone, tenant internal notes, or assessment scores).
 */
export interface PublicCertificateVerification {
  certificateId: string;
  studentName: string;
  collegeName: string;
  courseName: string;
  issuedAt: string;
  status: 'PENDING' | 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  verificationUrl: string;
  hasPdf: boolean;
  downloadUrl?: string;
}

@Injectable()
export class CertificatesService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly auditLogService: AuditLogService,
    @Optional() private readonly queueService?: QueueService,
    @Optional() @Inject(STORAGE_PORT) private readonly storagePort?: StoragePort,
  ) {}

  // --- Templates ---

  async listTemplates(tenantId: string): Promise<CertificateTemplateRecord[]> {
    const snap = await this.firestore
      .collection('certificateTemplates')
      .where('tenantId', '==', tenantId)
      .limit(100)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
      } as CertificateTemplateRecord;
    });
  }

  async createTemplate(
    tenantId: string,
    actorUid: string,
    input: CertificateTemplateInput,
  ): Promise<CertificateTemplateRecord> {
    const docRef = this.firestore.collection('certificateTemplates').doc();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const record: CertificateTemplateRecord = {
      id: docRef.id,
      tenantId,
      createdBy: actorUid,
      ...input,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await docRef.set({ ...record, createdAt: serverTs, updatedAt: serverTs });
    return record;
  }

  async updateTemplate(
    tenantId: string,
    templateId: string,
    input: UpdateCertificateTemplateInput,
  ): Promise<CertificateTemplateRecord> {
    const docRef = this.firestore
      .collection('certificateTemplates')
      .doc(templateId);
    const snap = await docRef.get();
    if (!snap.exists || snap.data()?.['tenantId'] !== tenantId) {
      throw new NotFoundException({
        code: 'CERTIFICATE_TEMPLATE_NOT_FOUND',
        message: `Certificate template "${templateId}" not found`,
      });
    }

    const updatedAt = new Date().toISOString();
    await docRef.set(
      { ...input, updatedAt: this.firestore.serverTimestamp() },
      { merge: true },
    );

    return {
      ...(snap.data() as CertificateTemplateRecord),
      ...input,
      id: snap.id,
      updatedAt,
    };
  }

  // --- Student Certificate Listing / Generate / Revoke / Public Verify ---

  async listCertificatesForUser(
    tenantId: string,
    userId: string,
  ): Promise<CertificateRecord[]> {
    const snap = await this.firestore
      .collection('certificates')
      .where('tenantId', '==', tenantId)
      .where('userId', '==', userId)
      .limit(50)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        certificateId: String(data['certificateId'] ?? doc.id),
        issuedAt: this.firestore.normalizeTimestamp(data['issuedAt']),
      } as CertificateRecord;
    });
  }

  async generateCertificate(
    tenantId: string,
    input: GenerateCertificateInput,
  ): Promise<CertificateRecord> {
    // Cryptographically random, non-guessable UUIDv4 certificateId
    const certificateId = randomUUID();
    const issuedAt = new Date().toISOString();
    const verificationUrl = `/certificates/verify/${certificateId}`;

    const record: CertificateRecord = {
      id: certificateId,
      certificateId,
      tenantId,
      userId: input.userId,
      templateId: input.templateId,
      studentName: input.studentName,
      collegeName: input.collegeName,
      courseName: input.courseName,
      score: input.score,
      grade: input.grade,
      status: 'PENDING',
      verificationUrl,
      issuedAt,
      expiresAt: input.expiresAt,
    };

    await this.firestore
      .collection('certificates')
      .doc(certificateId)
      .set({
        ...record,
        isPublic: true,
        createdAt: this.firestore.serverTimestamp(),
        updatedAt: this.firestore.serverTimestamp(),
      });

    if (this.queueService) {
      await this.queueService.certificatesPdfQueue.add(
        'certificates-pdf',
        {
          certificateId,
          tenantId,
          userId: input.userId,
          recipientName: input.studentName,
          title: input.courseName,
          verificationCode: certificateId,
          issuedAt,
          ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
          idempotencyKey: `cert-pdf:${certificateId}`,
          correlationId: certificateId,
          forceRegenerate: false,
        },
        { jobId: `cert-pdf-${certificateId}` },
      );
    }

    return record;
  }

  async revokeCertificate(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    certificateId: string,
    input: RevokeCertificateInput,
  ): Promise<{ certificateId: string; status: 'REVOKED'; revokedAt: string }> {
    const docRef = this.firestore.collection('certificates').doc(certificateId);
    const snap = await docRef.get();
    if (!snap.exists || snap.data()?.['tenantId'] !== tenantId) {
      throw new NotFoundException({
        code: 'CERTIFICATE_NOT_FOUND',
        message: `Certificate "${certificateId}" not found`,
      });
    }

    const revokedAt = new Date().toISOString();
    await docRef.set(
      {
        status: 'REVOKED',
        revokeReason: input.reason,
        revokedBy: auth.uid,
        revokedAt,
        updatedAt: this.firestore.serverTimestamp(),
      },
      { merge: true },
    );

    await this.auditLogService.record({
      tenantId,
      actorId: auth.uid,
      actorRole: role,
      action: 'CERTIFICATE_REVOKED',
      targetType: 'certificate',
      targetId: certificateId,
      changes: {
        reason: input.reason,
        revokedAt,
      },
    });

    return { certificateId, status: 'REVOKED', revokedAt };
  }

  private isValidCertificateStorageKey(
    storageKey: string,
    tenantId: string,
    certificateId: string,
  ): boolean {
    if (
      !storageKey ||
      !tenantId ||
      !certificateId ||
      storageKey.includes('..') ||
      storageKey.includes('\\') ||
      tenantId.includes('/') ||
      certificateId.includes('/')
    ) {
      return false;
    }
    return storageKey === `certificates/${tenantId}/${certificateId}.pdf`;
  }

  async verifyCertificatePublic(
    certificateId: string,
  ): Promise<PublicCertificateVerification> {
    const trimmedId = certificateId.trim();
    if (!trimmedId || trimmedId.includes('/') || trimmedId.length > 128) {
      throw new BadRequestException({
        code: 'INVALID_CERTIFICATE_ID',
        message: 'Invalid certificate ID format',
      });
    }

    const snap = await this.firestore
      .collection('certificates')
      .doc(trimmedId)
      .get();

    if (!snap.exists) {
      throw new NotFoundException({
        code: 'CERTIFICATE_NOT_FOUND',
        message: `Certificate "${trimmedId}" not found`,
      });
    }

    const data = snap.data() ?? {};
    const tenantId =
      typeof data['tenantId'] === 'string' ? data['tenantId'] : '';
    const rawStatus = String(data['status'] ?? 'PENDING');
    const renderStatus = String(data['renderStatus'] ?? '');
    const storageKey =
      typeof data['storageKey'] === 'string' ? data['storageKey'] : '';
    const hasPdf = this.isValidCertificateStorageKey(
      storageKey,
      tenantId,
      snap.id,
    );
    const expiresAt =
      typeof data['expiresAt'] === 'string' ? data['expiresAt'] : undefined;

    let status: PublicCertificateVerification['status'] = 'PENDING';
    if (rawStatus === 'REVOKED') {
      status = 'REVOKED';
    } else if (
      rawStatus === 'EXPIRED' ||
      (expiresAt && Date.parse(expiresAt) < Date.now())
    ) {
      status = 'EXPIRED';
    } else if (
      (rawStatus === 'ACTIVE' || renderStatus === 'COMPLETED') &&
      hasPdf &&
      renderStatus !== 'FAILED'
    ) {
      status = 'ACTIVE';
    } else {
      status = 'PENDING';
    }

    // Return ONLY permitted public fields — never private student, tenant, or storageKey paths
    const verificationUrl = `/certificates/verify/${snap.id}`;
    return {
      certificateId: snap.id,
      studentName: String(data['studentName'] ?? data['recipientName'] ?? ''),
      collegeName: String(data['collegeName'] ?? ''),
      courseName: String(data['courseName'] ?? data['title'] ?? ''),
      issuedAt: String(data['issuedAt'] ?? ''),
      status,
      verificationUrl,
      hasPdf,
      ...(status === 'ACTIVE' && hasPdf
        ? {
            downloadUrl: `/api/v1/certificates/verify/${encodeURIComponent(snap.id)}/pdf`,
          }
        : {}),
    };
  }

  async getPublicCertificatePdf(
    certificateId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const trimmedId = certificateId.trim();
    if (!trimmedId || trimmedId.includes('/') || trimmedId.length > 128) {
      throw new BadRequestException({
        code: 'INVALID_CERTIFICATE_ID',
        message: 'Invalid certificate ID format',
      });
    }

    const snap = await this.firestore
      .collection('certificates')
      .doc(trimmedId)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'CERTIFICATE_NOT_FOUND',
        message: `Certificate "${trimmedId}" not found`,
      });
    }

    const verification = await this.verifyCertificatePublic(trimmedId);
    if (verification.status !== 'ACTIVE' || !verification.hasPdf) {
      throw new NotFoundException({
        code: 'CERTIFICATE_PDF_UNAVAILABLE',
        message: `Certificate PDF is not available for status "${verification.status}"`,
      });
    }

    if (!this.storagePort) {
      throw new NotFoundException({
        code: 'STORAGE_UNAVAILABLE',
        message: 'Certificate storage service is not configured',
      });
    }

    const data = snap.data() ?? {};
    const tenantId =
      typeof data['tenantId'] === 'string' ? data['tenantId'] : '';
    const storageKey =
      typeof data['storageKey'] === 'string' ? data['storageKey'] : '';
    if (!this.isValidCertificateStorageKey(storageKey, tenantId, snap.id)) {
      throw new NotFoundException({
        code: 'CERTIFICATE_PDF_UNAVAILABLE',
        message: 'Certificate PDF reference is invalid',
      });
    }

    const buffer = await this.storagePort.getObject(storageKey);
    const safeFileId = snap.id.replace(/[^a-zA-Z0-9_-]/g, '');
    return {
      buffer,
      filename: `certificate-${safeFileId}.pdf`,
    };
  }
}
