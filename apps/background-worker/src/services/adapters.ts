import * as admin from 'firebase-admin';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import type { BackgroundWorkerConfig } from '../config.js';
import { initializeBackgroundFirebaseApp } from './firebase-admin.js';

export interface PutStorageObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface StoredObjectResult {
  key: string;
  sizeBytes: number;
  contentType: string;
}

export interface BackgroundStorageAdapter {
  putObject(input: PutStorageObjectInput): Promise<StoredObjectResult>;
  deleteObject?(key: string): Promise<void>;
}

export interface SendEmailInput {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  templateKey?: string;
}

export interface SendEmailResult {
  messageId: string;
  accepted: string[];
  deliveredAt: string;
}

export interface BackgroundEmailAdapter {
  sendEmail(input: SendEmailInput): Promise<SendEmailResult>;
  close?(): Promise<void>;
}

export class LocalBackgroundStorageAdapter implements BackgroundStorageAdapter {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(key: string): string {
    const normalizedKey = key.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalizedKey || normalizedKey.includes('..')) {
      throw new Error(`Invalid storage key: "${key}"`);
    }
    const targetPath = path.resolve(this.baseDir, normalizedKey);
    const relative = path.relative(this.baseDir, targetPath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Storage key escapes base directory: "${key}"`);
    }
    return targetPath;
  }

  async putObject(input: PutStorageObjectInput): Promise<StoredObjectResult> {
    const targetPath = this.resolveSafePath(input.key);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, input.body);

    return {
      key: input.key,
      sizeBytes: input.body.byteLength,
      contentType: input.contentType,
    };
  }

  async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await rm(targetPath, { force: true });
  }
}

export class FirebaseBackgroundStorageAdapter
  implements BackgroundStorageAdapter
{
  constructor(
    private readonly config: Pick<
      BackgroundWorkerConfig,
      'firebaseProjectId' | 'firebaseStorageBucket'
    >,
  ) {}

  async putObject(input: PutStorageObjectInput): Promise<StoredObjectResult> {
    const app = initializeBackgroundFirebaseApp(this.config);
    const bucket = this.config.firebaseStorageBucket
      ? admin.storage(app).bucket(this.config.firebaseStorageBucket)
      : admin.storage(app).bucket();
    const file = bucket.file(input.key);
    await file.save(input.body, {
      contentType: input.contentType,
      metadata: input.metadata ? { metadata: input.metadata } : undefined,
      resumable: false,
    });

    return {
      key: input.key,
      sizeBytes: input.body.byteLength,
      contentType: input.contentType,
    };
  }

  async deleteObject(key: string): Promise<void> {
    const app = initializeBackgroundFirebaseApp(this.config);
    const bucket = this.config.firebaseStorageBucket
      ? admin.storage(app).bucket(this.config.firebaseStorageBucket)
      : admin.storage(app).bucket();
    await bucket.file(key).delete({ ignoreNotFound: true });
  }
}

export class ConsoleBackgroundEmailAdapter implements BackgroundEmailAdapter {
  sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
    const messageId = `console-${randomUUID()}`;
    const deliveredAt = new Date().toISOString();

    // Never log email body or credentials; log sanitized summary metadata only
    console.info(
      JSON.stringify({
        event: 'EMAIL_CONSOLE_DISPATCHED',
        messageId,
        recipientCount: input.to.length,
        templateKey: input.templateKey ?? 'custom',
        deliveredAt,
      }),
    );

    return Promise.resolve({
      messageId,
      accepted: input.to,
      deliveredAt,
    });
  }
}

export class SmtpBackgroundEmailAdapter implements BackgroundEmailAdapter {
  private readonly transporter: Transporter;

  constructor(
    private readonly fromAddress: string,
    host: string,
    port: number,
    secure: boolean,
    user: string,
    pass: string,
  ) {
    if (!host.trim()) {
      throw new Error('SMTP_HOST is required when EMAIL_ADAPTER=smtp');
    }

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user && pass ? { user, pass } : undefined,
    });
  }

  async sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
    const info = await this.transporter.sendMail({
      from: this.fromAddress,
      to: input.to.join(', '),
      subject: input.subject,
      text: input.text,
      html: input.html,
      replyTo: input.replyTo,
    });

    const messageId =
      typeof info.messageId === 'string' && info.messageId.length > 0
        ? info.messageId
        : randomUUID();

    return {
      messageId,
      accepted: input.to,
      deliveredAt: new Date().toISOString(),
    };
  }

  close(): Promise<void> {
    this.transporter.close();
    return Promise.resolve();
  }
}

export function createBackgroundStorageAdapter(
  config: BackgroundWorkerConfig,
): BackgroundStorageAdapter {
  if (config.storageAdapter === 'firebase') {
    return new FirebaseBackgroundStorageAdapter(config);
  }
  return new LocalBackgroundStorageAdapter(config.storageLocalDir);
}

export function createBackgroundEmailAdapter(
  config: BackgroundWorkerConfig,
): BackgroundEmailAdapter {
  if (config.emailAdapter === 'smtp') {
    return new SmtpBackgroundEmailAdapter(
      config.emailFrom,
      config.smtpHost,
      config.smtpPort,
      config.smtpSecure,
      config.smtpUser,
      config.smtpPass,
    );
  }
  return new ConsoleBackgroundEmailAdapter();
}
