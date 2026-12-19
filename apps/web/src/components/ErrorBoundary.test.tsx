// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { ErrorBoundary } from './ErrorBoundary';

function ThrowOnRender({
  shouldThrow,
  message = 'Internal crash Bearer secret-jwt-token',
}: {
  shouldThrow: boolean;
  message?: string;
}) {
  if (shouldThrow) {
    throw new Error(message);
  }
  return <div>Healthy Child Content</div>;
}

describe('ErrorBoundary', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      // suppress expected React error boundary logs in test output
    });
  });

  afterEach(() => {
    cleanup();
    consoleErrorSpy.mockRestore();
  });

  it('renders children normally when no error occurs', () => {
    render(
      <ErrorBoundary>
        <ThrowOnRender shouldThrow={false} />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Healthy Child Content')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('catches child render errors, shows safe accessible fallback, and redacts secrets in logs', () => {
    render(
      <ErrorBoundary>
        <ThrowOnRender
          shouldThrow
          message="Boom with Bearer my-secret-token and apiKey=supersecret"
        />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Something went wrong');
    expect(alert.textContent).not.toContain('my-secret-token');
    expect(alert.textContent).not.toContain('supersecret');
    expect(alert.textContent).not.toContain('ThrowOnRender');

    const boundaryLogCall = consoleErrorSpy.mock.calls.find(
      (call) => call[0] === '[ErrorBoundary] Uncaught render error',
    );
    expect(boundaryLogCall).toBeDefined();
    const loggedMeta = boundaryLogCall?.[1] as Record<string, unknown>;
    expect(loggedMeta['name']).toBe('Error');
    expect(loggedMeta['message']).toBe(
      'Boom with Bearer [REDACTED] and apiKey=[REDACTED]',
    );
  });

  it('recovers when Try again is clicked after the error condition clears', () => {
    let shouldThrow = true;
    function DynamicChild() {
      return <ThrowOnRender shouldThrow={shouldThrow} />;
    }

    const onReset = vi.fn<() => void>();

    render(
      <ErrorBoundary onReset={onReset}>
        <DynamicChild />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeTruthy();

    shouldThrow = false;
    act(() => {
      screen.getByRole('button', { name: 'Try again' }).click();
    });

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Healthy Child Content')).toBeTruthy();
  });

  it('navigates safely to home when Go to home is clicked inside React Router', () => {
    function RouterWrappedBoundary() {
      const navigate = useNavigate();
      return (
        <ErrorBoundary
          homePath="/"
          onGoHome={() => {
            navigate('/', { replace: true });
          }}
        >
          <Routes>
            <Route path="/" element={<div>Home Route</div>} />
            <Route path="/broken" element={<ThrowOnRender shouldThrow />} />
          </Routes>
        </ErrorBoundary>
      );
    }

    render(
      <MemoryRouter initialEntries={['/broken']}>
        <RouterWrappedBoundary />
      </MemoryRouter>,
    );

    expect(screen.getByRole('alert')).toBeTruthy();

    act(() => {
      screen.getByRole('button', { name: 'Go to home' }).click();
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Home Route')).toBeTruthy();
  });
});
