import type { CertificatePdfJobPayload } from '@fun-code/contracts';
import { certificatePdfJobSchema } from '@fun-code/validation';
import * as admin from 'firebase-admin';
import { createHash, randomUUID } from 'node:crypto';
import PDFDocument from 'pdfkit';
import type { BackgroundStorageAdapter } from '../services/adapters.js';

const DEFAULT_RENDER_LOCK_MS = 60_000;

export class CertificateRenderInFlightError extends Error {
  constructor(certificateId: string) {
    super(
      `Certificate "${certificateId}" already has an active PROCESSING render lock`,
    );
    this.name = 'CertificateRenderInFlightError';
  }
}

export class CertificateRenderLockLostError extends Error {
  constructor(certificateId: string, lockOwner: string) {
    super(
      `Certificate "${certificateId}" lost render lock for owner "${lockOwner}"`,
    );
    this.name = 'CertificateRenderLockLostError';
  }
}

export interface CertificatePdfProcessResult {
  certificateId: string;
  tenantId: string;
  storageKey: string;
  sizeBytes: number;
  deduplicated: boolean;
}

type LockAcquisitionResult =
  | { outcome: 'deduplicated'; storageKey: string; sizeBytes: number }
  | { outcome: 'in_flight' }
  | { outcome: 'acquired'; lockOwner: string };

export async function renderCertificatePdfBuffer(
  payload: CertificatePdfJobPayload,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 48,
    });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', (error: Error) => {
      reject(error);
    });

    doc
      .fontSize(14)
      .fillColor('#6C5CE7')
      .text('FUN CODE CERTIFICATE OF ACHIEVEMENT', { align: 'center' });
    doc.moveDown(1.2);
    doc
      .fontSize(28)
      .fillColor('#1E1B4B')
      .text(payload.recipientName, { align: 'center' });
    doc.moveDown(0.6);
    doc
      .fontSize(16)
      .fillColor('#334155')
      .text(`For successfully completing: ${payload.title}`, {
        align: 'center',
      });
    doc.moveDown(1.5);
    doc
      .fontSize(11)
      .fillColor('#475569')
      .text(`Verification Code: ${payload.verificationCode}`, {
        align: 'center',
      })
      .text(`Issued At: ${payload.issuedAt}`, { align: 'center' })
      .text(`Tenant ID: ${payload.tenantId}`, { align: 'center' });

    if (payload.expiresAt) {
      doc.text(`Expires At: ${payload.expiresAt}`, { align: 'center' });
    }

    doc.end();
  });
}

export async function processCertificatePdfJob(
  rawPayload: unknown,
  deps: {
    db: admin.firestore.Firestore;
    storage: BackgroundStorageAdapter;
    renderPdf?: (payload: CertificatePdfJobPayload) => Promise<Buffer>;
    lockDurationMs?: number;
    nowMs?: () => number;
  },
): Promise<CertificatePdfProcessResult> {
  const payload = certificatePdfJobSchema.parse(rawPayload);
  const certRef = deps.db.collection('certificates').doc(payload.certificateId);
  const renderRequestKey = createHash('sha256')
    .update(
      `${payload.tenantId}:${payload.certificateId}:${payload.idempotencyKey}`,
    )
    .digest('hex');
  const storageKey = `certificates/${payload.tenantId}/${payload.certificateId}.pdf`;
  const lockDurationMs = deps.lockDurationMs ?? DEFAULT_RENDER_LOCK_MS;
  const nowMs = (deps.nowMs ?? (() => Date.now()))();
  const serverTs = admin.firestore.FieldValue.serverTimestamp();

  const acquisition = await deps.db.runTransaction<LockAcquisitionResult>(
    async (tx) => {
      const snap = await tx.get(certRef);
      const existing: Record<string, unknown> = snap.data() ?? {};

      if (
        snap.exists &&
        typeof existing['tenantId'] === 'string' &&
        existing['tenantId'] !== payload.tenantId
      ) {
        throw new Error(
          `Tenant isolation violation for certificate "${payload.certificateId}"`,
        );
      }

      const existingStorageKey: unknown = existing['storageKey'];
      const existingRenderKey: unknown = existing['lastRenderRequestKey'];
      if (
        snap.exists &&
        typeof existingStorageKey === 'string' &&
        existingStorageKey.length > 0 &&
        (!payload.forceRegenerate || existingRenderKey === renderRequestKey)
      ) {
        return {
          outcome: 'deduplicated',
          storageKey: existingStorageKey,
          sizeBytes: Number(existing['pdfSizeBytes'] ?? 0),
        };
      }

      if (snap.exists && existing['renderStatus'] === 'PROCESSING') {
        const lockExpiresAtMs = existing['renderLockExpiresAtMs'];
        if (typeof lockExpiresAtMs === 'number' && lockExpiresAtMs > nowMs) {
          return { outcome: 'in_flight' };
        }
      }

      const lockOwner = randomUUID();
      tx.set(
        certRef,
        {
          id: payload.certificateId,
          tenantId: payload.tenantId,
          renderStatus: 'PROCESSING',
          renderLockOwner: lockOwner,
          renderLockExpiresAtMs: nowMs + lockDurationMs,
          pendingRenderRequestKey: renderRequestKey,
          updatedAt: serverTs,
          ...(snap.exists ? {} : { isPublic: true, createdAt: serverTs }),
        },
        { merge: true },
      );

      return { outcome: 'acquired', lockOwner };
    },
  );

  if (acquisition.outcome === 'deduplicated') {
    return {
      certificateId: payload.certificateId,
      tenantId: payload.tenantId,
      storageKey: acquisition.storageKey,
      sizeBytes: acquisition.sizeBytes,
      deduplicated: true,
    };
  }

  if (acquisition.outcome === 'in_flight') {
    throw new CertificateRenderInFlightError(payload.certificateId);
  }

  const releaseLockOnFailure = async (): Promise<void> => {
    await deps.db.runTransaction(async (tx) => {
      const snap = await tx.get(certRef);
      if (!snap.exists) {
        return;
      }
      const data: Record<string, unknown> = snap.data() ?? {};
      if (
        data['renderStatus'] === 'PROCESSING' &&
        data['renderLockOwner'] === acquisition.lockOwner
      ) {
        tx.set(
          certRef,
          {
            renderStatus: 'FAILED',
            renderLockOwner: admin.firestore.FieldValue.delete(),
            renderLockExpiresAtMs: admin.firestore.FieldValue.delete(),
            pendingRenderRequestKey: admin.firestore.FieldValue.delete(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
    });
  };

  let stored: Awaited<ReturnType<BackgroundStorageAdapter['putObject']>>;
  try {
    const pdfRenderer = deps.renderPdf ?? renderCertificatePdfBuffer;
    const pdfBuffer = await pdfRenderer(payload);

    stored = await deps.storage.putObject({
      key: storageKey,
      body: pdfBuffer,
      contentType: 'application/pdf',
      metadata: {
        tenantId: payload.tenantId,
        certificateId: payload.certificateId,
        verificationCode: payload.verificationCode,
      },
    });
  } catch (err: unknown) {
    await releaseLockOnFailure();
    throw err;
  }

  const commitResult = await deps.db.runTransaction<{
    committed: boolean;
    committedStorageKey?: unknown;
  }>(async (tx) => {
    const snap = await tx.get(certRef);
    if (!snap.exists) {
      return { committed: false };
    }
    const data: Record<string, unknown> = snap.data() ?? {};

    if (
      typeof data['tenantId'] === 'string' &&
      data['tenantId'] !== payload.tenantId
    ) {
      throw new Error(
        `Tenant isolation violation for certificate "${payload.certificateId}"`,
      );
    }

    if (
      data['renderStatus'] !== 'PROCESSING' ||
      data['renderLockOwner'] !== acquisition.lockOwner
    ) {
      return {
        committed: false,
        committedStorageKey: data['storageKey'],
      };
    }

    tx.set(
      certRef,
      {
        id: payload.certificateId,
        tenantId: payload.tenantId,
        userId: payload.userId,
        recipientName: payload.recipientName,
        title: payload.title,
        verificationCode: payload.verificationCode,
        issuedAt: payload.issuedAt,
        ...(payload.expiresAt ? { expiresAt: payload.expiresAt } : {}),
        storageKey: stored.key,
        pdfSizeBytes: stored.sizeBytes,
        lastRenderLockId: renderRequestKey,
        lastRenderRequestKey: renderRequestKey,
        renderStatus: 'COMPLETED',
        renderLockOwner: admin.firestore.FieldValue.delete(),
        renderLockExpiresAtMs: admin.firestore.FieldValue.delete(),
        pendingRenderRequestKey: admin.firestore.FieldValue.delete(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return { committed: true };
  });

  if (!commitResult.committed) {
    if (
      commitResult.committedStorageKey !== stored.key &&
      deps.storage.deleteObject
    ) {
      await deps.storage.deleteObject(stored.key).catch(() => undefined);
    }
    throw new CertificateRenderLockLostError(
      payload.certificateId,
      acquisition.lockOwner,
    );
  }

  return {
    certificateId: payload.certificateId,
    tenantId: payload.tenantId,
    storageKey: stored.key,
    sizeBytes: stored.sizeBytes,
    deduplicated: false,
  };
}
