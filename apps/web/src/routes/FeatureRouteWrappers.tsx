import { type ReactElement, useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { AiCoachPage } from '../features/ai-coach/AiCoachPage';
import { CertificateBuilderPage } from '../features/certificates/CertificateBuilderPage';
import { LeaderboardPage } from '../features/leaderboard/LeaderboardPage';
import { LearningPage } from '../features/learning/LearningPage';
import { resolveActiveTenantId } from '../lib/apiClient';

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
