// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LearningPage } from './LearningPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

  it('shows honest auth error when attempting to start without backend context', () => {
    render(<LearningPage />);

    fireEvent.click(
      screen.getByRole('button', { name: /Start Timed Assessment/i }),
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: /I Understand — Start Assessment/i }),
    );
    expect(screen.getByRole('alert').textContent).toMatch(/valid tenant/i);
  });

  it('integrates server-authoritative start, autosave, and submit lifecycle', async () => {
    const mockFetch = vi.fn((url: string) => {
      if (url.endsWith('/attempts')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              attempt: {
                id: 'attempt-srv-1',
                assessmentId: 'assess-1',
                tenantId: 'tenant-1',
                uid: 'u1',
                frozenVersion: 1,
                startedAt: '2026-12-26T00:00:00.000Z',
                expiresAt: new Date(Date.now() + 900_000).toISOString(),
                status: 'IN_PROGRESS',
                answers: {},
                objectiveScore: 0,
                objectiveMaxScore: 0,
                manualReviewQueued: false,
              },
              policyNotice: {
                durationMinutes: 15,
                aiPolicy: 'DISABLED',
                integritySignalsEnabled: ['PASTE'],
              },
            }),
        });
      }
      if (url.endsWith('/autosave')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              id: 'attempt-srv-1',
              status: 'IN_PROGRESS',
              answers: { q1: 1 },
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            id: 'attempt-srv-1',
            assessmentId: 'assess-1',
            tenantId: 'tenant-1',
            uid: 'u1',
            frozenVersion: 1,
            startedAt: '2026-12-26T00:00:00.000Z',
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
            status: 'SUBMITTED',
            answers: { q1: 1 },
            objectiveScore: 5,
            objectiveMaxScore: 5,
            manualReviewQueued: false,
          }),
      });
    });

    vi.stubGlobal('fetch', mockFetch);

    render(
      <LearningPage
        assessmentId="assess-1"
        tenantId="tenant-1"
        accessToken="tok-123"
        assessmentQuestions={[
          {
            questionId: 'q1',
            type: 'MCQ',
            prompt: 'Complexity of binary search?',
            options: ['O(n)', 'O(log n)'],
          },
        ]}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: /Start Timed Assessment/i }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /I Understand — Start Assessment/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/Attempt ID: attempt-srv-1/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText('O(log n)'));
    await waitFor(() => {
      expect(screen.getByText('Autosaved')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Submit Assessment/i }));
    await waitFor(() => {
      expect(screen.getByText(/Assessment SUBMITTED/i)).toBeTruthy();
      expect(screen.getByText(/5 \/ 5/)).toBeTruthy();
    });
  });

  it('shows visible autosave error and allows user to retry saving', async () => {
    let autosaveAttempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.endsWith('/attempts')) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                attempt: {
                  id: 'attempt-retry-1',
                  assessmentId: 'assess-1',
                  tenantId: 'tenant-1',
                  uid: 'u1',
                  frozenVersion: 1,
                  startedAt: '2026-12-26T00:00:00.000Z',
                  expiresAt: new Date(Date.now() + 900_000).toISOString(),
                  status: 'IN_PROGRESS',
                  answers: {},
                  objectiveScore: 0,
                  objectiveMaxScore: 0,
                  manualReviewQueued: false,
                },
                policyNotice: {
                  durationMinutes: 15,
                  aiPolicy: 'DISABLED',
                  integritySignalsEnabled: ['PASTE'],
                },
              }),
          });
        }
        autosaveAttempts += 1;
        if (autosaveAttempts === 1) {
          return Promise.resolve({ ok: false, status: 500 });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ id: 'attempt-retry-1' }),
        });
      }),
    );

    render(
      <LearningPage
        assessmentId="assess-1"
        tenantId="tenant-1"
        accessToken="tok-123"
        assessmentQuestions={[
          {
            questionId: 'q1',
            type: 'MCQ',
            prompt: 'Complexity of merge sort?',
            options: ['O(n)', 'O(n log n)'],
          },
        ]}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: /Start Timed Assessment/i }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /I Understand — Start Assessment/i }),
    );

    await waitFor(() => {
      expect(screen.getByText('Complexity of merge sort?')).toBeTruthy();
    });

    fireEvent.click(screen.getByLabelText('O(n log n)'));
    await waitFor(() => {
      expect(screen.getByText('Save Error')).toBeTruthy();
      expect(screen.getByRole('button', { name: /Retry Save/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry Save/i }));
    await waitFor(() => {
      expect(screen.getByText('Autosaved')).toBeTruthy();
    });
    expect(autosaveAttempts).toBe(2);
  });

  it('does not trust client localStorage to restore or extend an assessment attempt on reload', () => {
    // Recovery note: LearningPage no longer uses client localStorage for attempt
    // state or expiry. Full browser-refresh recovery awaits a dedicated backend
    // GET endpoint (e.g. GET /api/v1/assessment-attempts/:attemptId); until then
    // active attempts live purely in memory synced via POST /attempts,
    // PATCH /autosave, and POST /submit.
    const { unmount } = render(<LearningPage assessmentId="assess-1" />);
    unmount();

    render(<LearningPage assessmentId="assess-1" />);
    expect(screen.queryByText(/Active Timed Assessment/i)).toBeNull();
  });
});
