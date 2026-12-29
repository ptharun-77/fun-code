import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AppController } from './app.controller';

describe('AppController', () => {
  it('returns root service status envelope', () => {
    const controller = new AppController();
    const res = controller.getRootStatus();
    expect(res.success).toBe(true);
    expect(res.data.status).toBe('ok');
    expect(res.data.service).toBe('fun-code-api');
  });

  it('configures dev script with Nest CLI instead of tsx so emitDecoratorMetadata is preserved', () => {
    const pkgPath = join(__dirname, '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      scripts?: { dev?: string };
    };
    expect(pkg.scripts?.dev).toContain('nest start');
    expect(pkg.scripts?.dev).not.toContain('tsx');
  });
});
