import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    trace: 'on-first-retry',
  },
  webServer: {
    command:
      'pnpm --filter @fun-code/web exec vite --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env['CI'],
    timeout: 60_000,
    env: {
      VITE_API_BASE_URL: 'http://127.0.0.1:13001',
      VITE_WS_URL: 'http://127.0.0.1:13001',
      VITE_USE_FIREBASE_EMULATOR: 'false',
      VITE_FIREBASE_API_KEY: 'demo-e2e-api-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'funcode-e2e.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'funcode-e2e',
      VITE_FIREBASE_APP_ID: '1:1234567890:web:funcodee2e',
    },
  },
});
