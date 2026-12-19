import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import {
  CommonModule,
  createEmailPort,
  createStoragePort,
} from '../common.module';
import { EMAIL_PORT } from '../ports/email.port';
import { FirebaseStorageAdapter } from '../ports/firebase-storage.adapter';
import { LocalEmailAdapter } from '../ports/local-email.adapter';
import { LocalStorageAdapter } from '../ports/local-storage.adapter';
import { STORAGE_PORT } from '../ports/storage.port';

describe('LocalStorageAdapter & LocalEmailAdapter', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it('stores, reads, generates URL, and deletes files while blocking path traversal', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fun-code-storage-'));
    tempDirs.push(dir);
    const storage = new LocalStorageAdapter(dir);

    const meta = await storage.putObject({
      key: 'certificates/tenant-1/cert-1.pdf',
      body: Buffer.from('pdf-bytes'),
      contentType: 'application/pdf',
    });
    expect(meta.sizeBytes).toBe(9);

    const content = await storage.getObject('certificates/tenant-1/cert-1.pdf');
    expect(content.toString('utf8')).toBe('pdf-bytes');

    const signedUrl = await storage.getSignedReadUrl(
      'certificates/tenant-1/cert-1.pdf',
      600,
    );
    expect(signedUrl).toContain('expiresIn=600');

    await expect(storage.getObject('../../etc/passwd')).rejects.toThrow();

    await storage.deleteObject('certificates/tenant-1/cert-1.pdf');
    await expect(
      storage.getObject('certificates/tenant-1/cert-1.pdf'),
    ).rejects.toThrow();
  });

  it('records sent emails in memory without external provider', async () => {
    const email = new LocalEmailAdapter();
    const res = await email.sendEmail({
      to: 'student@college.edu',
      subject: 'Welcome to FUN CODE',
      text: 'Hello!',
    });

    expect(res.accepted).toEqual(['student@college.edu']);
    expect(email.getOutbox()).toHaveLength(1);
    expect(email.getOutbox()[0]?.subject).toBe('Welcome to FUN CODE');
  });

  it('instantiates STORAGE_PORT and EMAIL_PORT in CommonModule via validated env defaults', async () => {
    const app = await NestFactory.createApplicationContext(CommonModule);
    try {
      const storage = app.get<LocalStorageAdapter>(STORAGE_PORT);
      const email = app.get<LocalEmailAdapter>(EMAIL_PORT);
      expect(storage).toBeInstanceOf(LocalStorageAdapter);
      expect(email).toBeInstanceOf(LocalEmailAdapter);
    } finally {
      await app.close();
    }
  });

  it('selects supported storage/email adapters and fails clearly on unsupported or invalid configuration', () => {
    const prevStorageDir = process.env['STORAGE_LOCAL_DIR'];
    try {
      expect(
        createStoragePort({
          storageAdapter: 'local',
          firebaseStorageBucket: '',
        }),
      ).toBeInstanceOf(LocalStorageAdapter);
      expect(
        createStoragePort({
          storageAdapter: 'firebase',
          firebaseStorageBucket: 'fun-code-prod-bucket',
        }),
      ).toBeInstanceOf(FirebaseStorageAdapter);
      expect(createEmailPort({ emailAdapter: 'console' })).toBeInstanceOf(
        LocalEmailAdapter,
      );
      expect(createEmailPort({ emailAdapter: 'local' })).toBeInstanceOf(
        LocalEmailAdapter,
      );

      expect(() =>
        createStoragePort({
          storageAdapter: 'firebase',
          firebaseStorageBucket: '',
        }),
      ).toThrow(/FIREBASE_STORAGE_BUCKET is required/);

      expect(() =>
        createStoragePort({
          storageAdapter: 's3',
          firebaseStorageBucket: '',
        }),
      ).toThrow(/Unsupported STORAGE_ADAPTER="s3"/);

      expect(() =>
        createEmailPort({ emailAdapter: 'smtp' }),
      ).toThrow(/Unsupported EMAIL_ADAPTER="smtp"/);

      process.env['STORAGE_LOCAL_DIR'] = '   ';
      expect(() =>
        createStoragePort({
          storageAdapter: 'local',
          firebaseStorageBucket: '',
        }),
      ).toThrow(/Invalid STORAGE_LOCAL_DIR/);
    } finally {
      if (prevStorageDir === undefined) {
        delete process.env['STORAGE_LOCAL_DIR'];
      } else {
        process.env['STORAGE_LOCAL_DIR'] = prevStorageDir;
      }
    }
  });

  it('implements putObject, getObject, deleteObject, and getSignedReadUrl in FirebaseStorageAdapter and handles errors', async () => {
    const saveMock = vi.fn().mockResolvedValue(undefined);
    const downloadMock = vi
      .fn()
      .mockResolvedValueOnce([Buffer.from('%PDF-cert')])
      .mockRejectedValueOnce(new Error('No such object'));
    const deleteMock = vi.fn().mockResolvedValue(undefined);
    const getSignedUrlMock = vi
      .fn()
      .mockResolvedValue(['https://storage.googleapis.com/signed/cert-1.pdf']);

    const fileMock = vi.fn(() => ({
      save: saveMock,
      download: downloadMock,
      delete: deleteMock,
      getSignedUrl: getSignedUrlMock,
    }));
    const bucketMock = vi.fn(() => ({ file: fileMock }));
    const storageSpy = vi.spyOn(admin, 'storage').mockReturnValue({
      bucket: bucketMock,
    } as unknown as admin.storage.Storage);

    const mockFirebaseAdmin = {
      getApp: vi.fn().mockReturnValue({ name: '[DEFAULT]' }),
    } as unknown as FirebaseAdminService;

    try {
      const adapter = new FirebaseStorageAdapter(
        mockFirebaseAdmin,
        'fun-code-prod-bucket',
      );
      const key = 'certificates/tenant-1/cert-1.pdf';

      const meta = await adapter.putObject({
        key,
        body: Buffer.from('%PDF-cert'),
        contentType: 'application/pdf',
        metadata: { tenantId: 'tenant-1' },
      });
      expect(meta).toEqual({
        key,
        sizeBytes: 9,
        contentType: 'application/pdf',
      });
      expect(bucketMock).toHaveBeenCalledWith('fun-code-prod-bucket');
      expect(fileMock).toHaveBeenCalledWith(key);
      expect(saveMock).toHaveBeenCalledWith(
        Buffer.from('%PDF-cert'),
        expect.objectContaining({
          contentType: 'application/pdf',
          metadata: { metadata: { tenantId: 'tenant-1' } },
          resumable: false,
        }),
      );

      const downloaded = await adapter.getObject(key);
      expect(downloaded.toString('utf8')).toBe('%PDF-cert');

      await expect(adapter.getObject('certificates/tenant-1/missing.pdf')).rejects.toThrow(
        'No such object',
      );

      const signedUrl = await adapter.getSignedReadUrl(key, 600);
      expect(signedUrl).toBe('https://storage.googleapis.com/signed/cert-1.pdf');
      expect(getSignedUrlMock).toHaveBeenCalledWith(
        expect.objectContaining({ version: 'v4', action: 'read' }),
      );

      await adapter.deleteObject(key);
      expect(deleteMock).toHaveBeenCalledWith({ ignoreNotFound: true });

      await expect(adapter.getObject('../../etc/passwd')).rejects.toThrow(
        /Invalid storage key/,
      );

      const uninitAdmin = {
        getApp: vi.fn().mockReturnValue(null),
      } as unknown as FirebaseAdminService;
      const uninitAdapter = new FirebaseStorageAdapter(
        uninitAdmin,
        'fun-code-prod-bucket',
      );
      await expect(uninitAdapter.getObject(key)).rejects.toThrow(
        /Firebase Admin app is not initialized/,
      );
    } finally {
      storageSpy.mockRestore();
    }
  });
});
