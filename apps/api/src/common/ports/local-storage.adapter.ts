import { Injectable } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type {
  PutStorageObjectInput,
  StoragePort,
  StoredObjectMetadata,
} from './storage.port';

@Injectable()
export class LocalStorageAdapter implements StoragePort {
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = path.resolve(
      baseDir ?? process.env['STORAGE_LOCAL_DIR'] ?? './.local-storage',
    );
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

  async putObject(
    input: PutStorageObjectInput,
  ): Promise<StoredObjectMetadata> {
    const targetPath = this.resolveSafePath(input.key);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, input.body);

    return {
      key: input.key,
      sizeBytes: input.body.byteLength,
      contentType: input.contentType,
    };
  }

  async getObject(key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    return readFile(targetPath);
  }

  async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await rm(targetPath, { force: true });
  }

  getSignedReadUrl(key: string, expiresInSeconds = 300): Promise<string> {
    const targetPath = this.resolveSafePath(key);
    const encodedPath = encodeURIComponent(targetPath);
    return Promise.resolve(
      `file://localhost/${encodedPath}?expiresIn=${expiresInSeconds}`,
    );
  }
}
