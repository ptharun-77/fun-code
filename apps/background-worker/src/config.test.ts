import { describe, expect, it } from 'vitest';
import { getBackgroundWorkerConfig } from './config.js';

describe('background-worker config', () => {
  it('defaults to local storage and console email adapters', () => {
    const config = getBackgroundWorkerConfig();
    expect(config.storageAdapter).toBe('local');
    expect(config.emailAdapter).toBe('console');
  });
});
