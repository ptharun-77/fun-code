import { Injectable } from '@nestjs/common';
import * as admin from 'firebase-admin';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import type {
  PutStorageObjectInput,
  StoragePort,
  StoredObjectMetadata,
} from './storage.port';

@Injectable()
export class FirebaseStorageAdapter implements StoragePort {
  private readonly bucketName: string;

  constructor(
    private readonly firebaseAdmin: FirebaseAdminService,
    bucketName: string,
  ) {
    const trimmed = bucketName.trim();
    if (!trimmed) {
      throw new Error(
        'FIREBASE_STORAGE_BUCKET is required for FirebaseStorageAdapter',
      );
    }
    this.bucketName = trimmed;
  }

  private normalizeSafeKey(key: string): string {
    const normalizedKey = key.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalizedKey || normalizedKey.includes('..')) {
      throw new Error(`Invalid storage key: "${key}"`);
    }
    return normalizedKey;
  }

  private getBucket() {
    const app = this.firebaseAdmin.getApp();
    if (!app) {
      throw new Error(
        'Firebase Admin app is not initialized; set FIREBASE_PROJECT_ID',
      );
    }
    return admin.storage(app).bucket(this.bucketName);
  }

  async putObject(
    input: PutStorageObjectInput,
  ): Promise<StoredObjectMetadata> {
    const safeKey = this.normalizeSafeKey(input.key);
    const file = this.getBucket().file(safeKey);
    await file.save(input.body, {
      contentType: input.contentType,
      metadata: input.metadata ? { metadata: input.metadata } : undefined,
      resumable: false,
    });

    return {
      key: safeKey,
      sizeBytes: input.body.byteLength,
      contentType: input.contentType,
    };
  }

  async getObject(key: string): Promise<Buffer> {
    const safeKey = this.normalizeSafeKey(key);
    const [buffer] = await this.getBucket().file(safeKey).download();
    return buffer;
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = this.normalizeSafeKey(key);
    await this.getBucket().file(safeKey).delete({ ignoreNotFound: true });
  }

  async getSignedReadUrl(
    key: string,
    expiresInSeconds = 300,
  ): Promise<string> {
    const safeKey = this.normalizeSafeKey(key);
    const ttlSeconds = Math.max(1, Math.floor(expiresInSeconds));
    const [url] = await this.getBucket().file(safeKey).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + ttlSeconds * 1000,
    });
    return url;
  }
}
