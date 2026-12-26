// @vitest-environment jsdom

import { AccountStatus, type User } from '@fun-code/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import { LandingPage } from './LandingPage';

const mockUseAuth = vi.fn<() => AuthContextValue>();

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

function makeAuthState(
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  return {
    firebaseUser: null,
    user: null,
    memberships: [],
    loading: false,
    error: null,
    refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeUser(): User {
  return {
    id: 'uid-1',
    email: 'vandana@funcode.edu',
    displayName: 'Vandana Sharma',
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function mockMatchMedia(reducedMotion: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('LandingPage', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue(makeAuthState());
    mockMatchMedia(false);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders semantic landmarks, welcome hero copy, and unauthenticated CTAs to login and signup', async () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('contentinfo')).toBeTruthy();
    expect(screen.getByText('Hello, Future Developer!')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'Welcome to FUN CODE.',
    );
    expect(screen.getByText('Start your coding journey.')).toBeTruthy();

    const getStartedLinks = screen.getAllByRole('link', { name: 'Get Started' });
    expect(
      getStartedLinks.some((link) => link.getAttribute('href') === '/signup'),
    ).toBe(true);

    const loginLinks = screen.getAllByRole('link', { name: 'Login' });
    expect(loginLinks.some((link) => link.getAttribute('href') === '/login')).toBe(
      true,
    );

    const comments = await screen.findAllByText(
      'Hey coder! Zazu is here. Ready to create something amazing today?',
    );
    expect(comments.length).toBeGreaterThan(0);
    expect(
      await screen.findByRole('img', {
        name: /FUN CODE Astral Coding Universe: Twilight Citadel/i,
      }),
    ).toBeTruthy();
  });

  it('renders Open Workspace CTA when user is authenticated and active', () => {
    mockUseAuth.mockReturnValue(
      makeAuthState({
        firebaseUser: { uid: 'uid-1' } as unknown as FirebaseUser,
        user: makeUser(),
      }),
    );

    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    const workspaceLinks = screen.getAllByRole('link', { name: 'Open Workspace' });
    expect(
      workspaceLinks.some((link) => link.getAttribute('href') === '/dashboard'),
    ).toBe(true);
  });

  it('toggles mobile navigation menu and closes on Escape', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    const toggle = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('navigation', { name: 'Mobile public' })).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Mobile public' })).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it('renders static fallback cleanly when prefers-reduced-motion is enabled', async () => {
    mockMatchMedia(true);

    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    const comments = await screen.findAllByText(
      'Hey coder! Zazu is here. Ready to create something amazing today?',
    );
    expect(comments.length).toBeGreaterThan(0);
    expect(
      await screen.findByRole('img', {
        name: /FUN CODE Astral Coding Universe: Twilight Citadel/i,
      }),
    ).toBeTruthy();
  });

  it('cycles through platform capabilities via the interactive deck controls', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('01 / 04')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next capability' }));
    expect(screen.getByText('02 / 04')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Previous capability' }));
    expect(screen.getByText('01 / 04')).toBeTruthy();
  });

  it('renders Subject Explorer core subjects without removed Certification & Interview Preparation tab', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Explore What You Can Learn')).toBeTruthy();
    expect(screen.getByText('Data Structures & Algorithms')).toBeTruthy();
    expect(
      screen.queryByRole('tab', {
        name: 'Certification & Interview Preparation',
      }),
    ).toBeNull();
    expect(screen.queryByText('Interview Preparation')).toBeNull();
  });

  it('renders Horizontal Experience panels and allows stepping through Binary Search in Interactive Learning Preview', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('THE FUN CODE EXPERIENCE')).toBeTruthy();
    expect(screen.getByText('Designed for Your Coding Growth')).toBeTruthy();
    expect(screen.getAllByText('Learn with Direction').length).toBeGreaterThan(0);

    // Interactive Binary Search walkthrough for default target = 23
    expect(screen.getByText('Binary Search · Target: 23')).toBeTruthy();
    expect(screen.getByText(/arr\[3\] = 16 < 23/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Next Step' }));
    expect(screen.getByText(/arr\[5\] = 31 > 23/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Next Step' }));
    expect(screen.getByText(/arr\[4\] == 23\. Target found at index 4!/i)).toBeTruthy();

    // Switch target to 99 (not found case)
    fireEvent.click(screen.getByRole('button', { name: 'target = 99' }));
    expect(screen.getByText('Binary Search · Target: 99')).toBeTruthy();
  });
});
