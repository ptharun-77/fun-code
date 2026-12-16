import { Injectable } from '@nestjs/common';
import * as admin from 'firebase-admin';
import { FirebaseAdminService } from '../../firebase/firebase-admin.service';
import { FirestoreNotConfiguredError } from './firestore.errors';

@Injectable()
export class FirestoreService {
  private db: admin.firestore.Firestore | null = null;

  constructor(private readonly firebaseAdminService: FirebaseAdminService) {}

  getDb(): admin.firestore.Firestore {
    if (this.db) {
      return this.db;
    }

    const app = this.firebaseAdminService.getApp();
    if (!app) {
      throw new FirestoreNotConfiguredError();
    }

    this.db = admin.firestore(app);
    return this.db;
  }

  collection(name: string): admin.firestore.CollectionReference {
    return this.getDb().collection(name);
  }

  serverTimestamp(): admin.firestore.FieldValue {
    return admin.firestore.FieldValue.serverTimestamp();
  }

  batch(): admin.firestore.WriteBatch {
    return this.getDb().batch();
  }

  runTransaction<T>(
    updateFunction: (transaction: admin.firestore.Transaction) => Promise<T>,
  ): Promise<T> {
    return this.getDb().runTransaction(updateFunction);
  }

  normalizeTimestamp(value: unknown): string {
    if (typeof value === 'string') {
      return value;
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (
      typeof value === 'object' &&
      value !== null &&
      'toDate' in value &&
      typeof value.toDate === 'function'
    ) {
      return (value as { toDate: () => Date }).toDate().toISOString();
    }
    return new Date().toISOString();
  }
}
