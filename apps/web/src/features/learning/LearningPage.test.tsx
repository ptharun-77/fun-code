// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LearningPage } from './LearningPage';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

beforeAll(() => {
  Object.defineProperty(window, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('LearningPage', () => {
  it('renders all 6 curated study plan cards and My Assignments status pills', () => {
    render(<LearningPage />);

    expect(screen.getByText('DSA Foundations')).toBeTruthy();
    expect(screen.getByText('Arrays/Strings')).toBeTruthy();
    expect(screen.getByText('Trees/Graphs')).toBeTruthy();
    expect(screen.getByText('DP')).toBeTruthy();
    expect(screen.getByText('SQL')).toBeTruthy();
    expect(screen.getByText('Interview Prep')).toBeTruthy();

    expect(screen.getByText('Due Soon')).toBeTruthy();
    expect(screen.getByText('Graded')).toBeTruthy();
  });

  it('shows Transparent Policy Notice Modal before starting and recovers answers across reload', () => {
    const { unmount } = render(<LearningPage assessmentId="test-a1" />);

    fireEvent.click(
      screen.getByRole('button', { name: /Start Timed Assessment/i }),
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText(/Assessment Policy Notice/i)).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: /I Understand — Start Assessment/i }),
    );
    expect(screen.getByText(/Active Timed Assessment/i)).toBeTruthy();

    const codeBox = screen.getByPlaceholderText(/Write your solution here/i);
    fireEvent.change(codeBox, { target: { value: 'return [0, 1];' } });

    // Simulate browser refresh
    unmount();
    render(<LearningPage assessmentId="test-a1" />);
    expect(screen.getByText(/Active Timed Assessment/i)).toBeTruthy();
    expect(
      (screen.getByPlaceholderText(/Write your solution here/i) as HTMLTextAreaElement).value,
    ).toBe('return [0, 1];');
  });
});
