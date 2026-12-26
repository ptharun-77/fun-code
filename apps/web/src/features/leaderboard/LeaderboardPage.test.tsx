// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeaderboardPage } from './LeaderboardPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LeaderboardPage', () => {
  it('renders clearly labeled Demo Data when unauthenticated', () => {
    render(<LeaderboardPage />);

    expect(screen.getByText('Demo Data')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Global' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'College' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Department' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Batch' })).toBeTruthy();

    expect(screen.getByText('Adhiraj (You)')).toBeTruthy();
  });

  it('fetches backend scope endpoint when tab changes in live mode', async () => {
    const fetchMock = vi.fn((url: string) => {
      const scope = url.includes('/college')
        ? 'college'
        : url.includes('/department')
          ? 'department'
          : 'global';
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            scope,
            timeframe: 'all',
            version: 1,
            source: 'redis',
            entries: [
              {
                rank: 1,
                userId: 'u-live',
                displayName: `Top ${scope}`,
                collegeName: 'Test College',
                score: 500,
              },
            ],
            nextCursor: null,
          }),
      });
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <LeaderboardPage
        tenantId="t1"
        accessToken="tok-1"
        currentUserId="u-live"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Top global')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'College' }));
    await waitFor(() => {
      expect(screen.getByText('Top college')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Department' }));
    await waitFor(() => {
      expect(screen.getByText('Top department')).toBeTruthy();
    });
  });
});
