export interface WebEnvConfig {
  apiBaseUrl: string;
  wsUrl: string;
  useFirebaseEmulator: boolean;
  firebaseProjectId: string;
}

export function getWebEnv(): WebEnvConfig {
  return {
    apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3001',
    wsUrl: import.meta.env.VITE_WS_URL ?? 'http://localhost:3001',
    useFirebaseEmulator: import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true',
    firebaseProjectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '',
  };
}
