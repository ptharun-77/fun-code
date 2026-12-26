import { AccountStatus } from '@fun-code/contracts';
import { Button, Skeleton } from '@fun-code/ui';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { type ReactElement, useMemo } from 'react';
import { AppShell } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { StudentDashboardSections } from './StudentDashboardSections';
import { StudentDashboardWelcome } from './StudentDashboardWelcome';
import type { StudentDashboardData } from './types';

export interface StudentDashboardPageProps {
  data?: StudentDashboardData;
}

export function StudentDashboardContent({
  data = {},
}: StudentDashboardPageProps): ReactElement {
  const { user, memberships, loading, error, refreshProfile } = useAuth();
  const { status: realtimeStatus } = useRealtime();

  const primaryMembership = useMemo(
    () =>
      memberships.find((m) => m.status === AccountStatus.ACTIVE) ??
      memberships[0] ??
      null,
    [memberships],
  );

  if (loading) {
    return (
      <div className="space-y-6" aria-label="Loading student dashboard">
        <Skeleton className="h-52 w-full rounded-2xl" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
        </div>
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (error && user === null) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-fc-danger"
      >
        <div className="flex items-start gap-3">
          <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="space-y-1">
            <p className="font-semibold">Unable to load your student profile</p>
            <p className="text-xs">{error.message}</p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<RefreshCw aria-hidden="true" className="h-4 w-4" />}
          onClick={() => {
            void refreshProfile();
          }}
        >
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <StudentDashboardWelcome
        user={user}
        primaryMembership={primaryMembership}
        realtimeStatus={realtimeStatus}
      />
      <StudentDashboardSections
        data={data}
        primaryMembership={primaryMembership}
      />
    </div>
  );
}

export function StudentDashboardPage(
  props: StudentDashboardPageProps,
): ReactElement {
  return (
    <AppShell
      topNavTitle="Student Dashboard"
      topNavSubtitle="Astral Workspace"
    >
      <StudentDashboardContent {...props} />
    </AppShell>
  );
}

export default StudentDashboardPage;
