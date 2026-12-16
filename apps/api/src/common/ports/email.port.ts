export const EMAIL_PORT = Symbol('EMAIL_PORT');

export interface SendEmailInput {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

export interface SendEmailResult {
  messageId: string;
  accepted: string[];
  deliveredAt: string;
}

export interface EmailPort {
  sendEmail(input: SendEmailInput): Promise<SendEmailResult>;
}
