import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  EmailPort,
  SendEmailInput,
  SendEmailResult,
} from './email.port';

export interface RecordedEmail {
  messageId: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  deliveredAt: string;
}

@Injectable()
export class LocalEmailAdapter implements EmailPort {
  private readonly logger = new Logger(LocalEmailAdapter.name);
  private readonly outbox: RecordedEmail[] = [];

  sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
    const recipients = Array.isArray(input.to) ? input.to : [input.to];
    const messageId = `local-${randomUUID()}`;
    const deliveredAt = new Date().toISOString();

    this.outbox.push({
      messageId,
      to: recipients,
      subject: input.subject,
      text: input.text,
      html: input.html,
      deliveredAt,
    });

    this.logger.log(
      `[LocalEmailAdapter] Queued local email ${messageId} to ${recipients.length} recipient(s): "${input.subject}"`,
    );

    return Promise.resolve({
      messageId,
      accepted: recipients,
      deliveredAt,
    });
  }

  getOutbox(): readonly RecordedEmail[] {
    return this.outbox;
  }

  clearOutbox(): void {
    this.outbox.length = 0;
  }
}
