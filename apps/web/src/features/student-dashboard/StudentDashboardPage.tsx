import {
  AccountStatus,
  type Assignment,
  type Certificate,
  type Contest,
  type CursorPaginationResult,
  type Submission,
} from '@fun-code/contracts';
import { Button, Skeleton } from '@fun-code/ui';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { apiRequestJson } from '../../lib/apiClient';
import { StudentDashboardSections } from './StudentDashboardSections';
import { StudentDashboardWelcome } from './StudentDashboardWelcome';
import type { StudentDashboardData } from './types';

export interface StudentDashboardPageProps {
  data?: StudentDashboardData;
}

export function StudentDashboardContent({
  data,
}: StudentDashboardPageProps): ReactElement {
  const { firebaseUser, user, memberships, loading, error, refreshProfile } =
    useAuth();
  const { status: realtimeStatus } = useRealtime();
  const [liveData, setLiveData] = useState<StudentDashboardData>({});

  const primaryMembership = useMemo(
    () =>
      memberships.find((m) => m.status === AccountStatus.ACTIVE) ??
      memberships[0] ??
      null,
    [memberships],
  );

  const loadLiveDashboard = useCallback(async () => {
    const tenantId = primaryMembership?.tenantId ?? user?.defaultTenantId ?? '';
    if (
      data !== undefined ||
      !firebaseUser ||
      typeof firebaseUser.getIdToken !== 'function' ||
      !user?.id ||
      !tenantId
    ) {
      return;
    }
    setLiveData((prev) => ({ ...prev, isLoading: true, error: null }));
    const [assignRes, subRes, contestRes, certRes, s360Res] =
      await Promise.allSettled([
        apiRequestJson<Assignment[]>('/api/v1/assignments', {
          tenantId,
          firebaseUser,
        }),
        apiRequestJson<CursorPaginationResult<Submission> | Submission[]>(
          '/api/v1/submissions?limit=10',
          { tenantId, firebaseUser },
        ),
        apiRequestJson<Contest[]>('/api/v1/contests', {
          tenantId,
          firebaseUser,
        }),
        apiRequestJson<Certificate[]>('/api/v1/certificates', {
          tenantId,
          firebaseUser,
        }),
        apiRequestJson<{ skills?: Array<{ skillId?: string; skillName?: string }> }>(
          `/api/v1/students/${encodeURIComponent(user.id)}/360`,
          { tenantId, firebaseUser },
        ),
      ]);

    const unwrapList = <T,>(val: T[] | { items?: T[] } | undefined): T[] =>
      Array.isArray(val) ? val : Array.isArray(val?.items) ? val.items : [];

    const submissions =
      subRes.status === 'fulfilled' ? unwrapList(subRes.value) : undefined;
    const skills =
      s360Res.status === 'fulfilled' && Array.isArray(s360Res.value.skills)
        ? s360Res.value.skills
            .map((s) => s.skillName ?? s.skillId ?? '')
            .filter(Boolean)
        : undefined;

    const allFailed =
      assignRes.status === 'rejected' &&
      subRes.status === 'rejected' &&
      contestRes.status === 'rejected';

    setLiveData({
      assignments:
        assignRes.status === 'fulfilled'
          ? unwrapList(assignRes.value as Assignment[] | { items?: Assignment[] })
          : [],
      submissions: submissions ?? [],
      contests:
        contestRes.status === 'fulfilled'
          ? unwrapList(contestRes.value as Contest[] | { items?: Contest[] })
          : [],
      certificates:
        certRes.status === 'fulfilled'
          ? unwrapList(certRes.value as Certificate[] | { items?: Certificate[] })
          : [],
      skills: skills ?? [],
      isLoading: false,
      error: allFailed
        ? 'Unable to load dashboard activity from the backend API.'
        : null,
      onRetry: () => {
        void loadLiveDashboard();
      },
    });
  }, [data, firebaseUser, primaryMembership?.tenantId, user?.defaultTenantId, user?.id]);

  useEffect(() => {
    void loadLiveDashboard();
  }, [loadLiveDashboard]);

  const effectiveData = data ?? liveData;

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
        data={effectiveData}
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
