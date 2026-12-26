import { describe, expect, it } from 'vitest';
import { useAppStore } from './stores/useAppStore';

describe('useAppStore', () => {
  it('toggles sidebar state', () => {
    expect(useAppStore.getState().sidebarOpen).toBe(true);
    useAppStore.getState().toggleSidebar();
    expect(useAppStore.getState().sidebarOpen).toBe(false);
  });

  it('manages mobile navigation drawer state independently', () => {
    expect(useAppStore.getState().mobileNavOpen).toBe(false);
    useAppStore.getState().toggleMobileNav();
    expect(useAppStore.getState().mobileNavOpen).toBe(true);
    useAppStore.getState().closeMobileNav();
    expect(useAppStore.getState().mobileNavOpen).toBe(false);
  });
});
