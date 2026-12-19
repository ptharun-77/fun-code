import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CommonModule,
  createEmailPort,
  createStoragePort,
} from '../common.module';
import { EMAIL_PORT } from '../ports/email.port';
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
      expect(createStoragePort({ storageAdapter: 'local' })).toBeInstanceOf(
        LocalStorageAdapter,
      );
      expect(createEmailPort({ emailAdapter: 'console' })).toBeInstanceOf(
        LocalEmailAdapter,
      );
      expect(createEmailPort({ emailAdapter: 'local' })).toBeInstanceOf(
        LocalEmailAdapter,
      );

      expect(() =>
        createStoragePort({ storageAdapter: 'firebase' }),
      ).toThrow(/Unsupported STORAGE_ADAPTER="firebase"/);

      expect(() =>
        createEmailPort({ emailAdapter: 'smtp' }),
      ).toThrow(/Unsupported EMAIL_ADAPTER="smtp"/);

      process.env['STORAGE_LOCAL_DIR'] = '   ';
      expect(() =>
        createStoragePort({ storageAdapter: 'local' }),
      ).toThrow(/Invalid STORAGE_LOCAL_DIR/);
    } finally {
      if (prevStorageDir === undefined) {
        delete process.env['STORAGE_LOCAL_DIR'];
      } else {
        process.env['STORAGE_LOCAL_DIR'] = prevStorageDir;
      }
    }
  });
});
