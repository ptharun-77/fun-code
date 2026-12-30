import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const adminMock = vi.hoisted(() => {
  const apps: unknown[] = [];
  const initializeApp = vi.fn((options: unknown) => {
    const app = { name: '[DEFAULT]', options };
    apps.push(app);
    return app;
  });
  const cert = vi.fn((serviceAccount: unknown) => ({
    type: 'cert',
    serviceAccount,
  }));
  return { apps, initializeApp, cert };
});

vi.mock('firebase-admin', () => ({
  apps: adminMock.apps,
  initializeApp: adminMock.initializeApp,
  credential: {
    cert: adminMock.cert,
  },
}));

import { loadApiEnvFile } from '../config/env';
import { FirebaseAdminService } from './firebase-admin.service';

describe('FirebaseAdminService & API env loading', () => {
  const savedEnv: Record<string, string | undefined> = {};
  const envKeys = [
    'FIREBASE_PROJECT_ID',
    'FIREBASE_CLIENT_EMAIL',
    'FIREBASE_PRIVATE_KEY',
    'FIREBASE_STORAGE_BUCKET',
  ];

  beforeEach(() => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      Reflect.deleteProperty(process.env, key);
    }
    adminMock.apps.length = 0;
    adminMock.initializeApp.mockClear();
    adminMock.cert.mockClear();
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  it('returns null when FIREBASE_PROJECT_ID is missing', () => {
    const service = new FirebaseAdminService();
    expect(service.getApp()).toBeNull();
    expect(adminMock.initializeApp).not.toHaveBeenCalled();
  });

  it('initializes with ADC projectId when service-account cert vars are omitted and reuses existing app', () => {
    process.env['FIREBASE_PROJECT_ID'] = 'fun-code-dev';
    const service = new FirebaseAdminService();

    const first = service.getApp();
    const second = service.getApp();

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(adminMock.initializeApp).toHaveBeenCalledTimes(1);
    expect(adminMock.initializeApp).toHaveBeenCalledWith({
      projectId: 'fun-code-dev',
    });
    expect(adminMock.cert).not.toHaveBeenCalled();
  });

  it('reuses pre-initialized admin.apps[0] without creating duplicate Firebase apps', () => {
    const existingApp = { name: '[DEFAULT]' };
    adminMock.apps.push(existingApp);
    process.env['FIREBASE_PROJECT_ID'] = 'fun-code-dev';

    const service = new FirebaseAdminService();
    expect(service.getApp()).toBe(existingApp);
    expect(adminMock.initializeApp).not.toHaveBeenCalled();
  });

  it('uses credential.cert when FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY are provided', () => {
    process.env['FIREBASE_PROJECT_ID'] = 'fun-code-prod';
    process.env['FIREBASE_CLIENT_EMAIL'] = 'sa@fun-code-prod.iam.gserviceaccount.com';
    process.env['FIREBASE_PRIVATE_KEY'] = 'line1\\nline2';

    const service = new FirebaseAdminService();
    const app = service.getApp();

    expect(app).not.toBeNull();
    expect(adminMock.cert).toHaveBeenCalledWith({
      projectId: 'fun-code-prod',
      clientEmail: 'sa@fun-code-prod.iam.gserviceaccount.com',
      privateKey: 'line1\nline2',
    });
    expect(adminMock.initializeApp).toHaveBeenCalledTimes(1);
  });

  it('loads .env file without overwriting pre-set environment variables', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fun-code-env-'));
    const envFile = join(dir, '.env');
    try {
      writeFileSync(
        envFile,
        'FIREBASE_PROJECT_ID=from-file-project\nFIREBASE_STORAGE_BUCKET=from-file-bucket\n',
        'utf8',
      );
      process.env['FIREBASE_PROJECT_ID'] = 'preset-project';

      const loaded = loadApiEnvFile([envFile]);
      expect(loaded).toBe(true);
      expect(process.env['FIREBASE_PROJECT_ID']).toBe('preset-project');
      expect(process.env['FIREBASE_STORAGE_BUCKET']).toBe('from-file-bucket');

      expect(loadApiEnvFile([join(dir, 'missing.env')])).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
