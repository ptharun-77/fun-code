import { describe, expect, it } from 'vitest';
import { getJudgeWorkerConfig } from './config.js';

describe('judge-worker config', () => {
  it('provides sane default limits', () => {
    const config = getJudgeWorkerConfig();
    expect(config.concurrency).toBe(2);
    expect(config.defaultTimeoutMs).toBe(5000);
    expect(config.defaultMemoryLimitMb).toBe(128);
  });
});
