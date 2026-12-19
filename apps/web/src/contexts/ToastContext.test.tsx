// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ToastProvider, useToast, type ToastContextValue } from './ToastContext';

function ToastProbe({
  onCapture,
  label = 'default',
}: {
  onCapture: (ctx: ToastContextValue) => void;
  label?: string;
}) {
  const ctx = useToast();
  onCapture(ctx);
  return <div data-testid={`toast-count-${label}`}>{String(ctx.toasts.length)}</div>;
}

describe('ToastContext', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('throws when useToast is called outside ToastProvider', () => {
    function BrokenConsumer() {
      useToast();
      return null;
    }

    expect(() => render(<BrokenConsumer />)).toThrow(
      'useToast must be used within a ToastProvider',
    );
  });

  it('renders success, error, warning, and info variants with accessible live roles', () => {
    let ctx!: ToastContextValue;

    render(
      <ToastProvider>
        <ToastProbe
          onCapture={(c) => {
            ctx = c;
          }}
        />
      </ToastProvider>,
    );

    act(() => {
      ctx.success('Saved', 'Profile updated');
      ctx.error('Failed', 'Could not save changes');
      ctx.warning('Quota low', '85% used');
      ctx.info('Notice', 'Maintenance scheduled');
    });

    const statuses = screen.getAllByRole('status');
    const alerts = screen.getAllByRole('alert');

    expect(statuses).toHaveLength(3);
    expect(alerts).toHaveLength(1);

    expect(alerts[0]?.getAttribute('data-variant')).toBe('error');
    expect(alerts[0]?.getAttribute('aria-live')).toBe('assertive');
    expect(alerts[0]?.textContent).toContain('Failed');
    expect(alerts[0]?.textContent).toContain('Could not save changes');

    const statusVariants = statuses.map((el) => el.getAttribute('data-variant'));
    expect(statusVariants).toEqual(['success', 'warning', 'info']);
    for (const statusEl of statuses) {
      expect(statusEl.getAttribute('aria-live')).toBe('polite');
    }
  });

  it('supports multiple simultaneous notifications with unique IDs', () => {
    let ctx!: ToastContextValue;

    render(
      <ToastProvider>
        <ToastProbe
          onCapture={(c) => {
            ctx = c;
          }}
        />
      </ToastProvider>,
    );

    let id1 = '';
    let id2 = '';
    let id3 = '';
    act(() => {
      id1 = ctx.info('First');
      id2 = ctx.info('Second');
      id3 = ctx.info('Third');
    });

    expect(new Set([id1, id2, id3]).size).toBe(3);
    expect(screen.getByTestId('toast-count-default').textContent).toBe('3');
    expect(screen.getAllByRole('status')).toHaveLength(3);
  });

  it('automatically dismisses notifications after configurable duration and supports persistent toasts', () => {
    let ctx!: ToastContextValue;

    render(
      <ToastProvider>
        <ToastProbe
          onCapture={(c) => {
            ctx = c;
          }}
        />
      </ToastProvider>,
    );

    act(() => {
      ctx.toast({ title: 'Fast', variant: 'info', durationMs: 1200 });
      ctx.toast({ title: 'Slow', variant: 'success', durationMs: 3000 });
      ctx.toast({ title: 'Sticky', variant: 'warning', durationMs: 0 });
    });

    expect(screen.getByTestId('toast-count-default').textContent).toBe('3');

    act(() => {
      vi.advanceTimersByTime(1199);
    });
    expect(screen.getByTestId('toast-count-default').textContent).toBe('3');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByTestId('toast-count-default').textContent).toBe('2');
    expect(screen.queryByText('Fast')).toBeNull();
    expect(screen.getByText('Slow')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId('toast-count-default').textContent).toBe('1');
    expect(screen.queryByText('Slow')).toBeNull();
    expect(screen.getByText('Sticky')).toBeTruthy();
  });

  it('supports manual dismissal via button and clearAll while cleaning up timers', () => {
    let ctx!: ToastContextValue;
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    render(
      <ToastProvider>
        <ToastProbe
          onCapture={(c) => {
            ctx = c;
          }}
        />
      </ToastProvider>,
    );

    act(() => {
      ctx.success('Alpha', undefined, 5000);
      ctx.info('Beta', undefined, 5000);
      ctx.warning('Gamma', undefined, 5000);
    });

    expect(screen.getByTestId('toast-count-default').textContent).toBe('3');

    act(() => {
      screen.getByRole('button', { name: 'Dismiss Alpha' }).click();
    });

    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.getByTestId('toast-count-default').textContent).toBe('2');
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

    act(() => {
      ctx.clearAll();
    });

    expect(screen.getByTestId('toast-count-default').textContent).toBe('0');
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(3);
  });

  it('cleans up timers on provider unmount and ignores updates after unmount', () => {
    let ctx!: ToastContextValue;
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // suppress React console.error if any
    });

    const { unmount } = render(
      <ToastProvider>
        <ToastProbe
          onCapture={(c) => {
            ctx = c;
          }}
        />
      </ToastProvider>,
    );

    act(() => {
      ctx.info('One', undefined, 4000);
      ctx.error('Two', undefined, 6000);
    });

    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalledTimes(2);

    // Triggering toast/dismiss after unmount must not throw or warn
    let postUnmountId = 'non-empty';
    act(() => {
      postUnmountId = ctx.info('After unmount');
      ctx.dismiss('toast-1');
      vi.advanceTimersByTime(10000);
    });

    expect(postUnmountId).toBe('');
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('isolates toast state per ToastProvider instance', () => {
    let ctxA!: ToastContextValue;
    let ctxB!: ToastContextValue;

    render(
      <div>
        <ToastProvider>
          <ToastProbe
            label="a"
            onCapture={(c) => {
              ctxA = c;
            }}
          />
        </ToastProvider>
        <ToastProvider>
          <ToastProbe
            label="b"
            onCapture={(c) => {
              ctxB = c;
            }}
          />
        </ToastProvider>
      </div>,
    );

    act(() => {
      ctxA.success('Only in A');
    });

    expect(screen.getByTestId('toast-count-a').textContent).toBe('1');
    expect(screen.getByTestId('toast-count-b').textContent).toBe('0');
    expect(ctxB.toasts).toHaveLength(0);
  });
});
