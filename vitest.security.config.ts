import * as path from 'node:path';
import { defineConfig } from 'vitest/config';

const rootDir = __dirname;
const anchors = [
  path.join(rootDir, 'apps/api/package.json'),
  path.join(rootDir, 'apps/judge-worker/package.json'),
  path.join(rootDir, 'package.json'),
];

export default defineConfig({
  plugins: [
    {
      name: 'monorepo-tests-workspace-resolver',
      enforce: 'pre',
      async resolveId(source, _importer, options) {
        if (
          source.startsWith('.') ||
          source.startsWith('/') ||
          source.startsWith('\0') ||
          source.startsWith('node:') ||
          /^[A-Za-z]:[\\/]/.test(source) ||
          source === 'vitest' ||
          source.startsWith('vitest/') ||
          source.startsWith('@vitest/')
        ) {
          return null;
        }
        for (const anchor of anchors) {
          const resolved = await this.resolve(source, anchor, {
            ...options,
            skipSelf: true,
          });
          if (resolved) {
            return resolved;
          }
        }
        return null;
      },
    },
  ],
  test: {
    root: rootDir,
    include: ['tests/security/**/*.spec.ts'],
    environment: 'node',
    testTimeout: 30_000,
  },
});
