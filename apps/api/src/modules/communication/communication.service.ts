import {
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { EMAIL_PORT, type EmailPort } from '../../common/ports/email.port';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import type {
  CreateNotificationInput,
  NotificationPreferencesInput,
} from './communication.schemas';

export interface NotificationRecord {
  id: string;
  tenantId: string;
  userId: string;
  title: string;
  body: string;
  category: CreateNotificationInput['category'];
  read: boolean;
  createdAt: string;
}

@Injectable()
export class CommunicationService {
  constructor(
    private readonly firestore: FirestoreService,
    @Optional() private readonly realtimeGateway?: RealtimeGateway,
    @Optional() @Inject(EMAIL_PORT) private readonly emailPort?: EmailPort,
  ) {}

  async listNotifications(
    tenantId: string,
    userId: string,
  ): Promise<NotificationRecord[]> {
    const snap = await this.firestore
      .collection('notifications')
      .where('tenantId', '==', tenantId)
      .where('userId', '==', userId)
      .limit(100)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
      } as NotificationRecord;
    });
  }

  async createNotification(
    tenantId: string,
    input: CreateNotificationInput,
  ): Promise<NotificationRecord> {
    const docRef = this.firestore.collection('notifications').doc();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    // Never include private assessment/analytics details in notification payloads
    const record: NotificationRecord = {
      id: docRef.id,
      tenantId,
      userId: input.userId,
      title: input.title,
      body: input.body,
      category: input.category,
      read: false,
      createdAt: nowIso,
    };

    await docRef.set({
      ...record,
      createdAt: serverTs,
    });

    this.realtimeGateway?.server
      ?.to(`user:${input.userId}`)
      .emit('notification.created', record);

    if (input.recipientEmail && this.emailPort) {
      await this.emailPort
        .sendEmail({
          to: input.recipientEmail,
          subject: `[FUN CODE] ${input.title}`,
          text: input.body,
        })
        .catch(() => undefined);
    }

    return record;
  }

  async markAsRead(
    tenantId: string,
    userId: string,
    notificationId: string,
  ): Promise<{ id: string; read: true }> {
    const docRef = this.firestore
      .collection('notifications')
      .doc(notificationId);
    const snap = await docRef.get();
    if (
      !snap.exists ||
      snap.data()?.['tenantId'] !== tenantId ||
      snap.data()?.['userId'] !== userId
    ) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: `Notification "${notificationId}" not found`,
      });
    }

    await docRef.set({ read: true }, { merge: true });
    return { id: notificationId, read: true };
  }

  async getPreferences(
    tenantId: string,
    userId: string,
  ): Promise<NotificationPreferencesInput> {
    const prefId = `${tenantId}_${userId}`;
    const snap = await this.firestore
      .collection('notificationPreferences')
      .doc(prefId)
      .get();

    const data = snap.exists ? (snap.data() ?? {}) : {};
    return {
      inAppEnabled:
        typeof data['inAppEnabled'] === 'boolean' ? data['inAppEnabled'] : true,
      emailEnabled:
        typeof data['emailEnabled'] === 'boolean' ? data['emailEnabled'] : true,
      contestUpdates:
        typeof data['contestUpdates'] === 'boolean'
          ? data['contestUpdates']
          : true,
      assignmentReminders:
        typeof data['assignmentReminders'] === 'boolean'
          ? data['assignmentReminders']
          : true,
      certificateIssued:
        typeof data['certificateIssued'] === 'boolean'
          ? data['certificateIssued']
          : true,
    };
  }

  async updatePreferences(
    tenantId: string,
    userId: string,
    input: NotificationPreferencesInput,
  ): Promise<NotificationPreferencesInput & { updatedAt: string }> {
    const prefId = `${tenantId}_${userId}`;
    const updatedAt = new Date().toISOString();

    await this.firestore
      .collection('notificationPreferences')
      .doc(prefId)
      .set(
        {
          tenantId,
          userId,
          ...input,
          updatedAt: this.firestore.serverTimestamp(),
        },
        { merge: true },
      );

    return { ...input, updatedAt };
  }
}
