import { Injectable } from '@nestjs/common';
import * as admin from 'firebase-admin';
import { getApiEnv } from '../config/env';

@Injectable()
export class FirebaseAdminService {
  private app: admin.app.App | null = null;

  getApp(): admin.app.App | null {
    if (this.app) {
      return this.app;
    }
    if (admin.apps.length > 0) {
      this.app = admin.apps[0] ?? null;
      return this.app;
    }

    const env = getApiEnv();
    if (!env.firebaseProjectId) {
      return null;
    }

    this.app = admin.initializeApp({
      projectId: env.firebaseProjectId,
    });
    return this.app;
  }
}
