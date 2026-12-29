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

    const options: admin.AppOptions = {
      projectId: env.firebaseProjectId,
    };
    if (env.firebaseClientEmail && env.firebasePrivateKey) {
      options.credential = admin.credential.cert({
        projectId: env.firebaseProjectId,
        clientEmail: env.firebaseClientEmail,
        privateKey: env.firebasePrivateKey.replace(/\\n/g, '\n'),
      });
    }
    if (env.firebaseStorageBucket) {
      options.storageBucket = env.firebaseStorageBucket;
    }

    this.app = admin.initializeApp(options);
    return this.app;
  }
}
