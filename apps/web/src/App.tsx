import { QueryClientProvider } from '@tanstack/react-query';
import { Badge, Card } from '@fun-code/ui';
import { Code2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './contexts/AuthContext';
import { RealtimeProvider } from './contexts/RealtimeContext';
import { ToastProvider } from './contexts/ToastContext';
import { queryClient } from './lib/queryClient';

function ScaffoldHome(): ReactElement {
  return (
    <main className="min-h-screen bg-fc-canvas flex items-center justify-center p-6">
      <Card className="max-w-lg w-full space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-fc-primary-soft text-fc-primary">
              <Code2 className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-bold text-slate-900">FUN CODE</h1>
              <p className="text-xs text-slate-500">Monorepo Web Shell</p>
            </div>
          </div>
          <Badge variant="success">Scaffold Ready</Badge>
        </div>
        <p className="text-sm text-slate-600">
          React 18 + Vite + Tailwind CSS + React Router v6 + TanStack Query + Zustand + Zod.
        </p>
      </Card>
    </main>
  );
}

function AppRoutes(): ReactElement {
  const navigate = useNavigate();

  return (
    <ErrorBoundary
      homePath="/"
      onGoHome={() => {
        navigate('/', { replace: true });
      }}
    >
      <Routes>
        <Route path="*" element={<ScaffoldHome />} />
      </Routes>
    </ErrorBoundary>
  );
}

export function App(): ReactElement {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <RealtimeProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </RealtimeProvider>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
