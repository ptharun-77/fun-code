// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TWO_SUM_DEMO_VISUALIZATION } from './aiCoach.types';
import { AiCoachDrawer } from './AiCoachDrawer';
import { AiCoachPage } from './AiCoachPage';
import { AlgorithmVisualizer } from './AlgorithmVisualizer';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
});

describe('AlgorithmVisualizer', () => {
  it('renders Two Sum array [2, 7, 11, 15] and steps forward/back cleanly', () => {
    render(<AlgorithmVisualizer payload={TWO_SUM_DEMO_VISUALIZATION} />);

    expect(screen.getByText('Step 1 of 3')).toBeTruthy();
    expect(screen.getByTestId('viz-cell-0').textContent).toBe('2');
    expect(screen.getByTestId('viz-cell-1').textContent).toBe('7');
    expect(screen.getByTestId('viz-cell-2').textContent).toBe('11');
    expect(screen.getByTestId('viz-cell-3').textContent).toBe('15');

    fireEvent.click(screen.getByRole('button', { name: /Step Forward/i }));
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();
    expect(screen.getByText('j=1')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Step Back/i }));
    expect(screen.getByText('Step 1 of 3')).toBeTruthy();
  });
});

describe('AiCoachPage', () => {
  it('renders header, badges, 6 quick-action cards, and opens visualizer on Visualize click', async () => {
    render(<AiCoachPage problemId="two-sum" taskMode="PRACTICE" policyLevel="FULL" />);

    expect(
      screen.getByText(/AI Coach — Your personal coding buddy/i),
    ).toBeTruthy();
    expect(screen.getByText(/Level 2\/8: Concept Hint/i)).toBeTruthy();
    expect(screen.getByText(/Practice Mode/i)).toBeTruthy();

    // 6 quick-action cards
    expect(screen.getByText('Explain Problem')).toBeTruthy();
    expect(screen.getByText('Hints')).toBeTruthy();
    expect(screen.getByText('Debug Code')).toBeTruthy();
    expect(screen.getByText('Visualize')).toBeTruthy();
    expect(screen.getByText('Complexity')).toBeTruthy();
    expect(screen.getByText('Similar Problems')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Visualize/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/Two Sum — Pointer Walk \(Target = 9\)/i),
      ).toBeTruthy();
    });
  });

  it('displays Assessment Restriction Banner and hides chat input when policy is DISABLED', () => {
    render(
      <AiCoachPage
        problemId="exam-q1"
        taskMode="ASSESSMENT"
        policyLevel="DISABLED"
      />,
    );

    expect(screen.getByText(/AI Assistance Restricted/i)).toBeTruthy();
    expect(
      screen.queryByPlaceholderText(/Ask your AI Coach a question/i),
    ).toBeNull();
  });
});

describe('AiCoachDrawer', () => {
  it('renders when open and calls onClose when Close is clicked', () => {
    const onClose = vi.fn();
    const { rerender } = render(<AiCoachDrawer open={false} onClose={onClose} />);
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<AiCoachDrawer open onClose={onClose} />);
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Close AI Coach/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
