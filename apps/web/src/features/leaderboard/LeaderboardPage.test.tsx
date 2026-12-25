// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LeaderboardPage } from './LeaderboardPage';

afterEach(() => {
  cleanup();
});

describe('LeaderboardPage', () => {
  it('renders scope tabs, filters, medals, and highlights the current user row', () => {
    render(<LeaderboardPage />);

    expect(screen.getByRole('tab', { name: 'Global' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'College' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Department' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Batch' })).toBeTruthy();

    expect(screen.getByText('Adhiraj (You)')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'College' }));
    expect(screen.getByText(/College • ALL/i)).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText(/Search learner/i), {
      target: { value: 'Adhiraj' },
    });
    expect(screen.getByText('Adhiraj (You)')).toBeTruthy();
    expect(screen.queryByText('Meera S.')).toBeNull();
  });
});
