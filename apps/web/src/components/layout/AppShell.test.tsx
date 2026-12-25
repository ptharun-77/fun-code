// @vitest-environment jsdom

import { AccountStatus, type Membership, Role, type User } from '@fun-code/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import type { RealtimeContextValue } from '../../contexts/RealtimeContext';
import type { ToastContextValue } from '../../contexts/ToastContext';
import { useAppStore } from '../../stores/useAppStore';
import { AppShell } from './AppShell';

const mockUseAuth = vi.fn<() => AuthContextValue>();
const mockUseRealtime = vi.fn<() => RealtimeContextValue>();
const mockUseToast = vi.fn<() => ToastContextValue>();

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../contexts/RealtimeContext', () => ({
  useRealtime: () => mockUseRealtime(),
}));

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => mockUseToast(),
}));

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'uid-1',
    email: 'vandana@funcode.edu',
    displayName: 'Vandana Sharma',
    status: AccountStatus.ACTIVE,
    defaultTenantId: 'tenant-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeMembership(overrides: Partial<Membership> = {}): Membership {
  return {
    id: 'tenant-1_uid-1',
    tenantId: 'tenant-1',
    userId: 'uid-1',
    role: Role.STUDENT,
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeAuthValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    firebaseUser: { uid: 'uid-1', email: 'vandana@funcode.edu' } as unknown as FirebaseUser,
    user: makeUser(),
    memberships: [makeMembership()],
    loading: false,
    error: null,
    refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeRealtimeValue(
  overrides: Partial<RealtimeContextValue> = {},
): RealtimeContextValue {
  return {
    status: 'ready',
    isReady: true,
    lastError: null,
    readyPayload: null,
    subscribeToSubmission: vi.fn().mockResolvedValue({ ok: true }),
    unsubscribeFromSubmission: vi.fn().mockResolvedValue({ ok: true }),
    onSubmissionStatus: vi.fn(() => () => undefined),
    onSubmissionResult: vi.fn(() => () => undefined),
    ...overrides,
  };
}

function makeToastValue(): ToastContextValue {
  return {
    toasts: [],
    toast: vi.fn(() => 'toast-1'),
    success: vi.fn(() => 'toast-1'),
    error: vi.fn(() => 'toast-1'),
    warning: vi.fn(() => 'toast-1'),
    info: vi.fn(() => 'toast-1'),
    dismiss: vi.fn(),
    clearAll: vi.fn(),
  };
}

function renderShell({
  initialEntry = '/dashboard',
  tenantId,
  onSearchChange,
  searchValue,
}: {
  initialEntry?: string;
  tenantId?: string | null;
  onSearchChange?: (value: string) => void;
  searchValue?: string;
} = {}) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="*"
          element={
            <AppShell
              tenantId={tenantId}
              topNavTitle="Student Workspace"
              topNavSubtitle="Fall 2026 Cohort"
              searchValue={searchValue}
              onSearchChange={onSearchChange}
            >
              <div>Page Body</div>
            </AppShell>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AppShell & Navigation', () => {
  beforeEach(() => {
    useAppStore.setState({ sidebarOpen: true, mobileNavOpen: false });
    mockUseAuth.mockReturnValue(makeAuthValue());
    mockUseRealtime.mockReturnValue(makeRealtimeValue());
    mockUseToast.mockReturnValue(makeToastValue());
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders semantic landmarks, skip link, and marks active route with aria-current', () => {
    renderShell({ initialEntry: '/problems' });

    expect(screen.getByText('Skip to main content')).toBeTruthy();
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('complementary', { name: 'Workspace sidebar' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeTruthy();
    expect(screen.getByRole('main')).toBeTruthy();

    const problemsLink = screen.getByRole('link', { name: 'Problems' });
    expect(problemsLink.getAttribute('aria-current')).toBe('page');
    expect(screen.getByText('Live')).toBeTruthy();
  });

  it('filters management navigation items by tenant membership and role', () => {
    // Student does not see admin links
    renderShell({ tenantId: 'tenant-1' });
    expect(screen.queryByRole('link', { name: 'Cohort & Users' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    cleanup();

    // College admin with ACTIVE membership in tenant-1 sees management links for tenant-1
    mockUseAuth.mockReturnValue(
      makeAuthValue({
        memberships: [makeMembership({ tenantId: 'tenant-1', role: Role.COLLEGE_ADMIN })],
      }),
    );
    renderShell({ tenantId: 'tenant-1' });
    expect(screen.getByRole('link', { name: 'Cohort & Users' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeTruthy();
    cleanup();

    // Same user viewing tenant-2 without membership does not see tenant-scoped admin links
    renderShell({ tenantId: 'tenant-2' });
    expect(screen.queryByRole('link', { name: 'Cohort & Users' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
  });

  it('toggles desktop sidebar collapse state cleanly', () => {
    renderShell();

    const collapseButtons = screen.getAllByRole('button', {
      name: 'Collapse sidebar',
    });
    expect(collapseButtons.length).toBeGreaterThan(0);

    const firstCollapseButton = collapseButtons[0];
    expect(firstCollapseButton).toBeDefined();
    if (firstCollapseButton) {
      fireEvent.click(firstCollapseButton);
    }
    expect(useAppStore.getState().sidebarOpen).toBe(false);

    const expandButtons = screen.getAllByRole('button', {
      name: 'Expand sidebar',
    });
    expect(expandButtons.length).toBeGreaterThan(0);
  });

  it('opens mobile drawer with dialog semantics and closes on Escape while restoring focus', async () => {
    renderShell();

    const openMenuButton = screen.getByRole('button', { name: 'Open menu' });
    expect(openMenuButton.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(openMenuButton);

    const drawerDialog = await screen.findByRole('dialog', { name: 'Navigation' });
    expect(drawerDialog.getAttribute('aria-modal')).toBe('true');
    expect(openMenuButton.getAttribute('aria-expanded')).toBe('true');

    const closeButton = screen.getByRole('button', { name: 'Close menu' });
    expect(document.activeElement).toBe(closeButton);

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Navigation' })).toBeNull();
    });
    expect(document.activeElement).toBe(openMenuButton);
  });

  it('opens user menu and triggers signOut and refreshProfile actions', async () => {
    const authValue = makeAuthValue({
      memberships: [makeMembership({ role: Role.MENTOR })],
    });
    mockUseAuth.mockReturnValue(authValue);

    renderShell({ tenantId: 'tenant-1' });

    const menuTrigger = screen.getByRole('button', {
      name: 'Account menu for Vandana Sharma',
    });
    expect(screen.getByText('Mentor')).toBeTruthy();

    fireEvent.click(menuTrigger);
    expect(screen.getByText('vandana@funcode.edu')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh profile' }));
    await waitFor(() => {
      expect(authValue.refreshProfile).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(menuTrigger);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(authValue.signOut).toHaveBeenCalledTimes(1);
    });
  });

  it('restores focus to UserMenu trigger on Escape and dismisses on outside pointerdown', async () => {
    renderShell({ tenantId: 'tenant-1' });

    const menuTrigger = screen.getByRole('button', {
      name: 'Account menu for Vandana Sharma',
    });

    fireEvent.click(menuTrigger);
    expect(screen.getByText('vandana@funcode.edu')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByText('vandana@funcode.edu')).toBeNull();
    });
    expect(document.activeElement).toBe(menuTrigger);

    fireEvent.click(menuTrigger);
    expect(screen.getByText('vandana@funcode.edu')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    await waitFor(() => {
      expect(screen.queryByText('vandana@funcode.edu')).toBeNull();
    });
  });

  it('locks body scroll while mobile drawer is open and traps Tab/Shift+Tab focus', async () => {
    document.body.style.overflow = 'auto';
    const { unmount } = renderShell();

    const openMenuButton = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(openMenuButton);

    const dialog = await screen.findByRole('dialog', { name: 'Navigation' });
    expect(document.body.style.overflow).toBe('hidden');

    const closeButton = screen.getByRole('button', { name: 'Close menu' });
    expect(document.activeElement).toBe(closeButton);

    const links = Array.from(dialog.querySelectorAll<HTMLElement>('a[href]'));
    const brandLink = links[0];
    const lastLink = links[links.length - 1];
    expect(brandLink).toBeDefined();
    expect(lastLink).toBeDefined();

    // Shift+Tab from first focusable element (brand link) wraps to last link
    brandLink?.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(lastLink);

    // Tab from last link wraps back to first focusable element
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(brandLink);

    // Unmounting while open restores body overflow
    unmount();
    expect(document.body.style.overflow).toBe('auto');
  });

  it('toggles mobile search input and renders compact mobile realtime status', async () => {
    const onSearchChange = vi.fn();
    renderShell({ onSearchChange, searchValue: '' });

    expect(
      screen.getByRole('status', { name: 'Realtime status: Live' }),
    ).toBeTruthy();

    const searchToggle = screen.getByRole('button', { name: 'Open search' });
    fireEvent.click(searchToggle);

    const inputs = screen.getAllByPlaceholderText('Search problems, contests...');
    expect(inputs.length).toBe(2);
    const mobileInput = inputs[1];
    expect(mobileInput).toBeDefined();
    if (mobileInput) {
      fireEvent.change(mobileInput, { target: { value: 'graphs' } });
    }
    expect(onSearchChange).toHaveBeenCalledWith('graphs');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(
        screen.getAllByPlaceholderText('Search problems, contests...').length,
      ).toBe(1);
    });
    expect(document.activeElement).toBe(searchToggle);
  });

  it('renders nested route content via Outlet when children are omitted', () => {
    render(
      <MemoryRouter initialEntries={['/problems']}>
        <Routes>
          <Route element={<AppShell topNavTitle="Workspace" />}>
            <Route path="/problems" element={<div>Nested Problems View</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Nested Problems View')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Problems' }).getAttribute('aria-current'),
    ).toBe('page');
  });
});
