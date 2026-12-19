import * as admin from 'firebase-admin';
import type { BackgroundWorkerConfig } from '../config.js';

export class FirebaseNotConfiguredError extends Error {
  constructor() {
    super(
      'Firebase Admin SDK is not configured. Set GOOGLE_APPLICATION_CREDENTIALS, FIREBASE_PROJECT_ID, or FIRESTORE_EMULATOR_HOST.',
    );
    this.name = 'FirebaseNotConfiguredError';
  }
}

export function initializeBackgroundFirebaseApp(
  config: Pick<
    BackgroundWorkerConfig,
    'firebaseProjectId' | 'firebaseStorageBucket'
  >,
): admin.app.App {
  if (admin.apps.length > 0 && admin.apps[0]) {
    return admin.apps[0];
  }

  const projectId = config.firebaseProjectId.trim();
  const storageBucket = config.firebaseStorageBucket.trim();
  const hasGoogleAppCreds = Boolean(
    process.env['GOOGLE_APPLICATION_CREDENTIALS']?.trim(),
  );
  const hasEmulator = Boolean(process.env['FIRESTORE_EMULATOR_HOST']?.trim());
  const clientEmail = process.env['FIREBASE_CLIENT_EMAIL']?.trim() ?? '';
  const privateKeyRaw = process.env['FIREBASE_PRIVATE_KEY'] ?? '';
  const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();

  if (!projectId && !hasGoogleAppCreds && !hasEmulator && !(clientEmail && privateKey)) {
    throw new FirebaseNotConfiguredError();
  }

  const options: admin.AppOptions = {};
  if (projectId) {
    options.projectId = projectId;
  }
  if (storageBucket) {
    options.storageBucket = storageBucket;
  }

  if (clientEmail && privateKey) {
    options.credential = admin.credential.cert({
      projectId: projectId || undefined,
      clientEmail,
      privateKey,
    });
  } else if (hasGoogleAppCreds) {
    options.credential = admin.credential.applicationDefault();
  }

  return admin.initializeApp(options);
}

export function getBackgroundFirestore(
  config: Pick<
    BackgroundWorkerConfig,
    'firebaseProjectId' | 'firebaseStorageBucket'
  >,
): admin.firestore.Firestore {
  const app = initializeBackgroundFirebaseApp(config);
  return admin.firestore(app);
}
