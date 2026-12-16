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
});
