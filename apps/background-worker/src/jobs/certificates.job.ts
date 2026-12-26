import * as admin from 'firebase-admin';
import PDFDocument from 'pdfkit';
import type { BackgroundStorageAdapter } from '../services/adapters.js';

export interface CertificateJobInput {
  certificateId: string;
  tenantId: string;
  studentName: string;
  collegeName?: string;
  courseName: string;
  score?: string;
  grade?: string;
  issuedAt: string;
  verificationBaseUrl?: string;
}

export interface CertificateJobOutput {
  certificateId: string;
  storageKey: string;
  sizeBytes: number;
  verificationUrl: string;
  status: 'ACTIVE';
}

interface OptionalQrCodeModule {
  toBuffer?: (
    text: string,
    options?: { width?: number; margin?: number },
  ) => Promise<Buffer>;
}

async function tryRenderQrBuffer(verificationUrl: string): Promise<Buffer | null> {
  try {
    // Dynamic import so the worker compiles even if `qrcode` is not yet installed.
    const moduleName = 'qrcode';
    const mod = (await import(moduleName)) as OptionalQrCodeModule & {
      default?: OptionalQrCodeModule;
    };
    const toBuffer = mod.toBuffer ?? mod.default?.toBuffer;
    if (typeof toBuffer === 'function') {
      return await toBuffer(verificationUrl, { width: 140, margin: 1 });
    }
    return null;
  } catch {
    return null;
  }
}

export async function renderStyledCertificatePdf(
  input: CertificateJobInput,
): Promise<Buffer> {
  const verificationUrl = `${input.verificationBaseUrl ?? ''}/certificates/verify/${input.certificateId}`;
  const qrBuffer = await tryRenderQrBuffer(verificationUrl);

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 40,
    });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', (error: Error) => {
      reject(error);
    });

    const width = doc.page.width;
    const height = doc.page.height;

    // Decorative Indigo / Lavender borders
    doc
      .rect(20, 20, width - 40, height - 40)
      .lineWidth(4)
      .strokeColor('#6C5CE7')
      .stroke();
    doc
      .rect(30, 30, width - 60, height - 60)
      .lineWidth(1.5)
      .strokeColor('#A29BFE')
      .stroke();

    doc.moveDown(1.8);
    doc
      .fontSize(13)
      .fillColor('#6C5CE7')
      .text('FUN CODE', { align: 'center', characterSpacing: 3 });

    doc.moveDown(0.5);
    doc
      .fontSize(30)
      .fillColor('#1E1B4B')
      .text('Certificate of Achievement', { align: 'center' });

    doc.moveDown(0.8);
    doc
      .fontSize(13)
      .fillColor('#64748B')
      .text('This certifies that', { align: 'center' });

    doc.moveDown(0.4);
    doc
      .fontSize(32)
      .fillColor('#6C5CE7')
      .text(input.studentName, { align: 'center' });

    if (input.collegeName) {
      doc.moveDown(0.2);
      doc
        .fontSize(14)
        .fillColor('#334155')
        .text(input.collegeName, { align: 'center' });
    }

    doc.moveDown(0.7);
    doc
      .fontSize(15)
      .fillColor('#334155')
      .text(`has successfully completed ${input.courseName}`, {
        align: 'center',
      });

    if (input.score || input.grade) {
      doc.moveDown(0.4);
      const summary = [
        input.score ? `Score: ${input.score}` : '',
        input.grade ? `Grade: ${input.grade}` : '',
      ]
        .filter(Boolean)
        .join('  •  ');
      doc.fontSize(13).fillColor('#10B981').text(summary, { align: 'center' });
    }

    // Footer: signature on left, QR verification block on right
    const footerY = height - 140;
    doc
      .moveTo(72, footerY + 45)
      .lineTo(250, footerY + 45)
      .lineWidth(1)
      .strokeColor('#94A3B8')
      .stroke();
    doc
      .fontSize(11)
      .fillColor('#475569')
      .text('Program Director', 72, footerY + 52, { width: 178, align: 'center' })
      .text(`Issued: ${input.issuedAt.slice(0, 10)}`, 72, footerY + 68, {
        width: 178,
        align: 'center',
      });

    if (qrBuffer) {
      doc.image(qrBuffer, width - 170, footerY - 5, { width: 92, height: 92 });
    } else {
      doc
        .rect(width - 170, footerY - 5, 92, 92)
        .lineWidth(1)
        .strokeColor('#6C5CE7')
        .stroke();
      doc
        .fontSize(9)
        .fillColor('#6C5CE7')
        .text('SCAN TO\nVERIFY', width - 170, footerY + 28, {
          width: 92,
          align: 'center',
        });
    }

    doc
      .fontSize(8)
      .fillColor('#64748B')
      .text(verificationUrl, 0, height - 46, { align: 'center' });

    doc.end();
  });
}

export async function runCertificatesJob(
  input: CertificateJobInput,
  deps: {
    db: admin.firestore.Firestore;
    storage: BackgroundStorageAdapter;
  },
): Promise<CertificateJobOutput> {
  const certRef = deps.db.collection('certificates').doc(input.certificateId);
  const storageKey = `certificates/${input.tenantId}/${input.certificateId}.pdf`;
  const verificationUrl = `/certificates/verify/${input.certificateId}`;

  try {
    const pdfBuffer = await renderStyledCertificatePdf(input);
    const stored = await deps.storage.putObject({
      key: storageKey,
      body: pdfBuffer,
      contentType: 'application/pdf',
      metadata: {
        tenantId: input.tenantId,
        certificateId: input.certificateId,
      },
    });

    await certRef.set(
      {
        status: 'ACTIVE',
        renderStatus: 'COMPLETED',
        storageKey: stored.key,
        pdfSizeBytes: stored.sizeBytes,
        verificationUrl,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      certificateId: input.certificateId,
      storageKey: stored.key,
      sizeBytes: stored.sizeBytes,
      verificationUrl,
      status: 'ACTIVE',
    };
  } catch (error) {
    // Never mark a certificate ACTIVE when PDF generation or storage fails.
    await certRef
      .set(
        {
          status: 'PENDING',
          renderStatus: 'FAILED',
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
      .catch(() => undefined);
    throw error;
  }
}
