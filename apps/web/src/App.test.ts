import { describe, expect, it } from 'vitest';
import { useAppStore } from './stores/useAppStore';

describe('useAppStore', () => {
  it('toggles sidebar state', () => {
    expect(useAppStore.getState().sidebarOpen).toBe(true);
    useAppStore.getState().toggleSidebar();
    expect(useAppStore.getState().sidebarOpen).toBe(false);
  });
});
