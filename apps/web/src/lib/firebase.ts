import { type FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import { type Auth, connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  type Firestore,
  getFirestore,
} from 'firebase/firestore';
import { getWebEnv } from './env';

export class FirebaseClientConfigError extends Error {
  constructor(missingKeys: string[]) {
    super(
      `Missing required Firebase client environment variables: ${missingKeys.join(', ')}`,
    );
    this.name = 'FirebaseClientConfigError';
  }
}

let authEmulatorConnected = false;
let firestoreEmulatorConnected = false;

export function getFirebaseApp(): FirebaseApp {
  if (getApps().length > 0) {
    return getApp();
  }

  const { firebase } = getWebEnv();
  const missing: string[] = [];
  if (!firebase.apiKey) {
    missing.push('VITE_FIREBASE_API_KEY');
  }
  if (!firebase.authDomain) {
    missing.push('VITE_FIREBASE_AUTH_DOMAIN');
  }
  if (!firebase.projectId) {
    missing.push('VITE_FIREBASE_PROJECT_ID');
  }
  if (!firebase.appId) {
    missing.push('VITE_FIREBASE_APP_ID');
  }

  if (missing.length > 0) {
    throw new FirebaseClientConfigError(missing);
  }

  return initializeApp({
    apiKey: firebase.apiKey,
    authDomain: firebase.authDomain,
    projectId: firebase.projectId,
    storageBucket: firebase.storageBucket || undefined,
    messagingSenderId: firebase.messagingSenderId || undefined,
    appId: firebase.appId,
  });
}

export function getFirebaseAuth(): Auth {
  const app = getFirebaseApp();
  const auth = getAuth(app);
  const env = getWebEnv();

  if (env.useFirebaseEmulator && !authEmulatorConnected) {
    const rawHost = env.firebaseAuthEmulatorHost.trim();
    const emulatorUrl = /^https?:\/\//i.test(rawHost)
      ? rawHost
      : `http://${rawHost}`;
    connectAuthEmulator(auth, emulatorUrl, { disableWarnings: true });
    authEmulatorConnected = true;
  }

  return auth;
}

export function getFirebaseFirestore(): Firestore {
  const app = getFirebaseApp();
  const db = getFirestore(app);
  const env = getWebEnv();

  if (env.useFirebaseEmulator && !firestoreEmulatorConnected) {
    const raw = env.firestoreEmulatorHost.trim().replace(/^https?:\/\//i, '');
    const [hostPart, portPart] = raw.split(':');
    const host = hostPart && hostPart.length > 0 ? hostPart : 'localhost';
    const parsedPort = Number(portPart);
    const port =
      Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 8080;
    connectFirestoreEmulator(db, host, port);
    firestoreEmulatorConnected = true;
  }

  return db;
}

export function resetFirebaseEmulatorStateForTest(): void {
  authEmulatorConnected = false;
  firestoreEmulatorConnected = false;
}
