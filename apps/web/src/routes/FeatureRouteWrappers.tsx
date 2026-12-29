import { type ReactElement, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, Card, EmptyState, Skeleton } from '@fun-code/ui';
import { Award, ExternalLink } from 'lucide-react';
import { AppShell } from '../components/layout';
import { useAuth } from '../contexts/AuthContext';
import { AiCoachPage } from '../features/ai-coach/AiCoachPage';
import { CertificateBuilderPage } from '../features/certificates/CertificateBuilderPage';
import { type ContestListItem, ContestsPage } from '../features/contests/ContestsPage';
import { LeaderboardPage } from '../features/leaderboard/LeaderboardPage';
import { LearningPage } from '../features/learning/LearningPage';
import {
  fetchNotificationPreferences,
  updateNotificationPreferences,
  updateUserSettings,
} from '../features/profile/profileApi';
import { SettingsPage } from '../features/profile/SettingsPage';
import type { NotificationPreferences } from '../features/profile/types';
import { CodingWorkspacePage } from '../features/workspace/CodingWorkspacePage';
import type { WorkspaceProblemBundle } from '../features/workspace/types';
import {
  fetchWorkspaceProblemBundle,
  fetchWorkspaceProblems,
  runWorkspaceSampleViaSubmit,
} from '../features/workspace/workspaceApi';
import { apiRequestJson, resolveActiveTenantId } from '../lib/apiClient';
import { getWebEnv } from '../lib/env';

function useResolvedAuthSession(): {
  tenantId: string | undefined;
  accessToken: string | undefined;
  userId: string | undefined;
} {
  const { firebaseUser, user, memberships } = useAuth();
  const [accessToken, setAccessToken] = useState<string | undefined>(undefined);

  const tenantId =
    resolveActiveTenantId(user, memberships) ?? undefined;

  useEffect(() => {
    let active = true;
    if (!firebaseUser || typeof firebaseUser.getIdToken !== 'function') {
      setAccessToken(undefined);
      return () => {
        active = false;
      };
    }

    void firebaseUser
      .getIdToken()
      .then((token) => {
        if (active) {
          setAccessToken(token);
        }
      })
      .catch(() => {
        if (active) {
          setAccessToken(undefined);
        }
      });

    return () => {
      active = false;
    };
  }, [firebaseUser]);

  return {
    tenantId,
    accessToken,
    userId: user?.id,
  };
}

export function AiCoachRouteView(): ReactElement {
  const { tenantId, accessToken } = useResolvedAuthSession();
  return <AiCoachPage tenantId={tenantId} accessToken={accessToken} />;
}

export function AssignmentsRouteView(): ReactElement {
  const { tenantId, accessToken } = useResolvedAuthSession();
  return <LearningPage tenantId={tenantId} accessToken={accessToken} />;
}

export function LeaderboardRouteView(): ReactElement {
  const { tenantId, accessToken, userId } = useResolvedAuthSession();
  return (
    <LeaderboardPage
      tenantId={tenantId}
      accessToken={accessToken}
      currentUserId={userId}
    />
  );
}

export function CertificateBuilderRouteView(): ReactElement {
  const { tenantId, accessToken } = useResolvedAuthSession();
  return (
    <CertificateBuilderPage tenantId={tenantId} accessToken={accessToken} />
  );
}

interface ApiContestRecord {
  id: string;
  title: string;
  scope?: ContestListItem['scope'];
  durationMinutes?: number;
  status?: ContestListItem['status'];
  startsAt?: string;
}

export function ContestsRouteView(): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const tenantId = resolveActiveTenantId(user, memberships) ?? '';
  const [contests, setContests] = useState<ContestListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadContests = useCallback(async () => {
    if (!firebaseUser || !tenantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const items = await apiRequestJson<ApiContestRecord[]>('/api/v1/contests', {
        tenantId,
        firebaseUser,
      });
      setContests(
        (Array.isArray(items) ? items : []).map((c) => ({
          id: c.id,
          title: c.title,
          scope: c.scope ?? 'COLLEGE',
          durationMinutes: c.durationMinutes ?? 60,
          status: c.status ?? 'SCHEDULED',
          startLabel: c.startsAt
            ? new Date(c.startsAt).toLocaleString('en-US', {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })
            : 'Scheduled',
        })),
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to load contests.',
      );
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, tenantId]);

  useEffect(() => {
    void loadContests();
  }, [loadContests]);

  const handleRegister = useCallback(
    async (contestId: string) => {
      if (!firebaseUser || !tenantId) {
        throw new Error('Active workspace session required.');
      }
      await apiRequestJson(`/api/v1/contests/${encodeURIComponent(contestId)}/register`, {
        method: 'POST',
        tenantId,
        firebaseUser,
      });
    },
    [firebaseUser, tenantId],
  );

  if (loading) {
    return (
      <AppShell topNavTitle="Contests" topNavSubtitle="Campus & global coding contests">
        <div className="space-y-4">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      </AppShell>
    );
  }

  if (error) {
    return (
      <AppShell topNavTitle="Contests" topNavSubtitle="Campus & global coding contests">
        <Card className="p-6 space-y-3">
          <p className="text-sm font-medium text-fc-danger">{error}</p>
          <Button variant="secondary" size="sm" onClick={() => void loadContests()}>
            Retry
          </Button>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell topNavTitle="Contests" topNavSubtitle="Campus & global coding contests">
      <ContestsPage contests={contests} onRegister={handleRegister} />
    </AppShell>
  );
}

interface IssuedCertificateItem {
  id: string;
  certificateId: string;
  courseName: string;
  collegeName: string;
  status: string;
  issuedAt: string;
  verificationUrl: string;
}

export function MyCertificatesRouteView(): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const tenantId = resolveActiveTenantId(user, memberships) ?? '';
  const [certs, setCerts] = useState<IssuedCertificateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseUser || !tenantId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void apiRequestJson<IssuedCertificateItem[]>('/api/v1/certificates', {
      tenantId,
      firebaseUser,
    })
      .then((items) => {
        if (!cancelled) {
          setCerts(Array.isArray(items) ? items : []);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Unable to load certificates.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [firebaseUser, tenantId]);

  const { apiBaseUrl } = getWebEnv();

  return (
    <AppShell topNavTitle="Certificates" topNavSubtitle="Verified credentials & achievements">
      <div className="mx-auto max-w-5xl space-y-4">
        {loading ? (
          <Skeleton className="h-44 w-full rounded-2xl" />
        ) : error ? (
          <Card className="p-6 text-sm text-fc-danger">{error}</Card>
        ) : certs.length === 0 ? (
          <Card className="p-8">
            <EmptyState
              icon={<Award className="h-6 w-6" />}
              title="No certificates issued yet"
              description="Complete verified courses, assessments, or contests to earn your official FUN CODE certificate."
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {certs.map((cert) => (
              <Card key={cert.id} className="space-y-3 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {cert.courseName}
                    </h2>
                    <p className="text-xs text-slate-500">{cert.collegeName}</p>
                  </div>
                  <Badge variant={cert.status === 'ACTIVE' ? 'success' : 'warning'}>
                    {cert.status}
                  </Badge>
                </div>
                <p className="text-xs text-slate-500">
                  Issued {new Date(cert.issuedAt).toLocaleDateString('en-US')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Link to={`/certificates/verify/${encodeURIComponent(cert.certificateId)}`}>
                    <Button size="sm" variant="secondary" rightIcon={<ExternalLink className="h-3.5 w-3.5" />}>
                      Verify Credential
                    </Button>
                  </Link>
                  {cert.status === 'ACTIVE' ? (
                    <a
                      href={`${apiBaseUrl}/api/v1/certificates/verify/${encodeURIComponent(cert.certificateId)}/pdf`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Button size="sm" variant="ghost">
                        Download PDF
                      </Button>
                    </a>
                  ) : null}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export function SettingsRouteView(): ReactElement {
  const { firebaseUser, user, memberships, refreshProfile } = useAuth();
  const tenantId = resolveActiveTenantId(user, memberships) ?? '';
  const [initialNotifications, setInitialNotifications] = useState<
    NotificationPreferences | undefined
  >(undefined);

  useEffect(() => {
    if (!firebaseUser || !tenantId) {
      return;
    }
    let cancelled = false;
    void firebaseUser
      .getIdToken()
      .then((token) => fetchNotificationPreferences(token, tenantId))
      .then((prefs) => {
        if (!cancelled) {
          setInitialNotifications({
            assignments: prefs.assignmentReminders,
            contests: prefs.contestUpdates,
            aiMentor: true,
            announcements: true,
            inAppChannel: prefs.inAppEnabled,
            emailChannel: prefs.emailEnabled,
          });
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [firebaseUser, tenantId]);

  return (
    <SettingsPage
      initialNotifications={initialNotifications}
      onSaveProfile={async (profile) => {
        if (!firebaseUser) {
          throw new Error('Authentication session required.');
        }
        const token = await firebaseUser.getIdToken();
        await updateUserSettings(token, tenantId || undefined, {
          displayName: profile.displayName,
          rollNumber: profile.rollNumber,
          department: profile.department,
          batch: profile.batch,
          graduationYear: profile.graduationYear,
          preferredLanguage: profile.preferredLanguage,
          bio: profile.bio,
          goals: profile.learningGoals,
          githubUrl: profile.githubUrl,
          linkedinUrl: profile.linkedinUrl,
          portfolioUrl: profile.portfolioUrl,
        });
        await refreshProfile();
      }}
      onSaveNotifications={async (prefs: NotificationPreferences) => {
        if (!firebaseUser || !tenantId) {
          throw new Error('Active workspace session required.');
        }
        const token = await firebaseUser.getIdToken();
        await updateNotificationPreferences(token, tenantId, {
          inAppEnabled: prefs.inAppChannel,
          emailEnabled: prefs.emailChannel,
          contestUpdates: prefs.contests,
          assignmentReminders: prefs.assignments,
          certificateIssued: true,
        });
      }}
      onSavePrivacy={async (privacy) => {
        if (!firebaseUser) {
          throw new Error('Authentication session required.');
        }
        const token = await firebaseUser.getIdToken();
        await updateUserSettings(token, tenantId || undefined, {
          privacy: {
            showProfileOnLeaderboard: privacy.leaderboardVisible,
            allowMentorVisibility: privacy.publicProfile,
          },
        });
      }}
    />
  );
}

export function CodingWorkspaceRouteView(): ReactElement {
  const { slug } = useParams<{ slug?: string }>();
  const { firebaseUser, user, memberships } = useAuth();
  const tenantId = resolveActiveTenantId(user, memberships) ?? '';
  const [problemBundle, setProblemBundle] =
    useState<WorkspaceProblemBundle | null>(null);

  useEffect(() => {
    if (!firebaseUser) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();

    const loadProblem = async (): Promise<void> => {
      try {
        const token = await firebaseUser.getIdToken();
        let targetSlug = slug?.trim();
        if (!targetSlug) {
          const list = await fetchWorkspaceProblems(
            token,
            tenantId || undefined,
            controller.signal,
          );
          targetSlug = list[0]?.slug ?? list[0]?.id;
        }
        if (!targetSlug) {
          return;
        }
        const bundle = await fetchWorkspaceProblemBundle(
          token,
          targetSlug,
          tenantId || undefined,
          controller.signal,
        );
        if (!cancelled) {
          setProblemBundle(bundle);
        }
      } catch {
        // CodingWorkspacePage renders its empty state if no problems are seeded
      }
    };

    void loadProblem();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [firebaseUser, slug, tenantId]);

  return (
    <CodingWorkspacePage
      problemBundle={problemBundle}
      onRunSample={
        firebaseUser && tenantId
          ? async (req) => {
              const token = await firebaseUser.getIdToken();
              return runWorkspaceSampleViaSubmit(token, tenantId, req);
            }
          : undefined
      }
    />
  );
}
