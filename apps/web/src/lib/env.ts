export interface FirebaseWebEnvConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface WebEnvConfig {
  apiBaseUrl: string;
  wsUrl: string;
  useFirebaseEmulator: boolean;
  firebaseProjectId: string;
  firebaseAuthEmulatorHost: string;
  firestoreEmulatorHost: string;
  firebase: FirebaseWebEnvConfig;
}

export function getWebEnv(): WebEnvConfig {
  const rawApiBase =
    import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3001';
  const firebaseProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '';

  return {
    apiBaseUrl: rawApiBase.replace(/\/+$/, ''),
    wsUrl: import.meta.env.VITE_WS_URL ?? 'http://localhost:3001',
    useFirebaseEmulator: import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true',
    firebaseProjectId,
    firebaseAuthEmulatorHost:
      import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST ??
      'http://localhost:9099',
    firestoreEmulatorHost:
      import.meta.env.VITE_FIRESTORE_EMULATOR_HOST ?? 'localhost:8080',
    firebase: {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? '',
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
      projectId: firebaseProjectId,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
      messagingSenderId:
        import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
      appId: import.meta.env.VITE_FIREBASE_APP_ID ?? '',
    },
  };
}
