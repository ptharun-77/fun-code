import { emailNotificationJobSchema } from '@fun-code/validation';
import * as admin from 'firebase-admin';
import { createHash, randomUUID } from 'node:crypto';
import type { BackgroundEmailAdapter } from '../services/adapters.js';

const DEFAULT_EMAIL_LEASE_MS = 60_000;

export class EmailDeliveryInFlightError extends Error {
  constructor(deliveryId: string) {
    super(`Email delivery "${deliveryId}" already has an active PROCESSING lease`);
    this.name = 'EmailDeliveryInFlightError';
  }
}

export class EmailDeliveryLeaseLostError extends Error {
  constructor(deliveryId: string, leaseOwner: string) {
    super(
      `Email delivery "${deliveryId}" lost PROCESSING lease for owner "${leaseOwner}"`,
    );
    this.name = 'EmailDeliveryLeaseLostError';
  }
}

export interface EmailNotificationProcessResult {
  deliveryId: string;
  tenantId: string;
  messageId: string;
  recipientCount: number;
  deduplicated: boolean;
}

type LeaseAcquisitionOutcome =
  | {
      outcome: 'already_sent';
      messageId: string;
      recipientCount: number;
    }
  | { outcome: 'in_flight' }
  | { outcome: 'acquired'; leaseOwner: string };

export async function processEmailNotificationJob(
  rawPayload: unknown,
  deps: {
    db: admin.firestore.Firestore;
    email: BackgroundEmailAdapter;
    leaseDurationMs?: number;
    nowMs?: () => number;
  },
): Promise<EmailNotificationProcessResult> {
  const payload = emailNotificationJobSchema.parse(rawPayload);
  const deliveryId = createHash('sha256')
    .update(`${payload.tenantId}:${payload.idempotencyKey}`)
    .digest('hex');

  const deliveryRef = deps.db.collection('emailDeliveries').doc(deliveryId);
  const leaseDurationMs = deps.leaseDurationMs ?? DEFAULT_EMAIL_LEASE_MS;
  const nowMs = (deps.nowMs ?? (() => Date.now()))();
  const serverTs = admin.firestore.FieldValue.serverTimestamp();

  const acquisition = await deps.db.runTransaction<LeaseAcquisitionOutcome>(
    async (tx) => {
      const snap = await tx.get(deliveryRef);
      const data: Record<string, unknown> = snap.data() ?? {};

      if (snap.exists && data['status'] === 'SENT') {
        const messageId =
          typeof data['messageId'] === 'string' ? data['messageId'] : '';
        return {
          outcome: 'already_sent',
          messageId,
          recipientCount: Number(data['recipientCount'] ?? payload.to.length),
        };
      }

      if (snap.exists && data['status'] === 'PROCESSING') {
        const leaseExpiresAtMs = data['leaseExpiresAtMs'];
        if (typeof leaseExpiresAtMs === 'number' && leaseExpiresAtMs > nowMs) {
          return { outcome: 'in_flight' };
        }
      }

      const leaseOwner = randomUUID();
      const createdAtValue: unknown = snap.exists
        ? (data['createdAt'] ?? serverTs)
        : serverTs;

      tx.set(
        deliveryRef,
        {
          id: deliveryId,
          tenantId: payload.tenantId,
          recipientCount: payload.to.length,
          subject: payload.subject,
          templateKey: payload.templateKey ?? 'custom',
          idempotencyKey: payload.idempotencyKey,
          status: 'PROCESSING',
          leaseOwner,
          leaseExpiresAtMs: nowMs + leaseDurationMs,
          createdAt: createdAtValue,
          updatedAt: serverTs,
        },
        { merge: true },
      );

      return { outcome: 'acquired', leaseOwner };
    },
  );

  if (acquisition.outcome === 'already_sent') {
    return {
      deliveryId,
      tenantId: payload.tenantId,
      messageId: acquisition.messageId,
      recipientCount: acquisition.recipientCount,
      deduplicated: true,
    };
  }

  if (acquisition.outcome === 'in_flight') {
    throw new EmailDeliveryInFlightError(deliveryId);
  }

  let sendResult: Awaited<ReturnType<BackgroundEmailAdapter['sendEmail']>>;
  try {
    sendResult = await deps.email.sendEmail({
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
      replyTo: payload.replyTo,
      templateKey: payload.templateKey,
    });
  } catch (err: unknown) {
    // Release lease only if this worker still owns it; never overwrite newer owner or SENT
    await deps.db.runTransaction(async (tx) => {
      const snap = await tx.get(deliveryRef);
      if (!snap.exists) {
        return;
      }
      const data: Record<string, unknown> = snap.data() ?? {};
      if (
        data['status'] === 'PROCESSING' &&
        data['leaseOwner'] === acquisition.leaseOwner
      ) {
        tx.set(
          deliveryRef,
          {
            status: 'FAILED',
            leaseOwner: admin.firestore.FieldValue.delete(),
            leaseExpiresAtMs: admin.firestore.FieldValue.delete(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
    });
    throw err;
  }

  const completed = await deps.db.runTransaction<boolean>(async (tx) => {
    const snap = await tx.get(deliveryRef);
    if (!snap.exists) {
      return false;
    }
    const data: Record<string, unknown> = snap.data() ?? {};
    if (
      data['status'] !== 'PROCESSING' ||
      data['leaseOwner'] !== acquisition.leaseOwner
    ) {
      return false;
    }

    tx.set(
      deliveryRef,
      {
        status: 'SENT',
        messageId: sendResult.messageId,
        sentAt: sendResult.deliveredAt,
        leaseOwner: admin.firestore.FieldValue.delete(),
        leaseExpiresAtMs: admin.firestore.FieldValue.delete(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return true;
  });

  if (!completed) {
    throw new EmailDeliveryLeaseLostError(deliveryId, acquisition.leaseOwner);
  }

  return {
    deliveryId,
    tenantId: payload.tenantId,
    messageId: sendResult.messageId,
    recipientCount: payload.to.length,
    deduplicated: false,
  };
}
