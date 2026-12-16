export const STORAGE_PORT = Symbol('STORAGE_PORT');

export interface PutStorageObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface StoredObjectMetadata {
  key: string;
  sizeBytes: number;
  contentType: string;
}

export interface StoragePort {
  putObject(input: PutStorageObjectInput): Promise<StoredObjectMetadata>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  getSignedReadUrl(key: string, expiresInSeconds?: number): Promise<string>;
}
