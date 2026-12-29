import type {
  AcceptInvitationResponse,
  InvitationPreviewResponse,
  Membership,
  Role,
} from '@fun-code/contracts';
import { getWebEnv } from '../../lib/env';

export interface InvitationPreview {
  tenantId: string;
  tenantName: string;
  role: Role;
  invitedEmail?: string;
  expiresAt?: string;
}

export type InvitationPreviewResult =
  | { status: 'valid'; invitation: InvitationPreview }
  | { status: 'invalid'; message: string }
  | { status: 'expired'; message: string }
  | { status: 'already_accepted'; message: string }
  | { status: 'integration_unavailable'; message: string }
  | { status: 'error'; message: string };

export interface AcceptInvitationByTokenRequest {
  token: string;
  idToken: string;
  idempotencyKey?: string;
}

export type AcceptInvitationByTokenResult =
  | {
      status: 'accepted';
      membership: Membership;
      activatedAt: string;
    }
  | { status: 'invalid'; message: string }
  | { status: 'expired'; message: string }
  | { status: 'already_accepted'; message: string }
  | {
      status: 'wrong_email';
      message: string;
      expectedEmail?: string;
      actualEmail?: string;
    }
  | { status: 'integration_unavailable'; message: string }
  | { status: 'error'; message: string };

export interface InvitationService {
  previewInvitation(
    token: string,
    signal?: AbortSignal,
  ): Promise<InvitationPreviewResult>;
  acceptInvitation(
    request: AcceptInvitationByTokenRequest,
    signal?: AbortSignal,
  ): Promise<AcceptInvitationByTokenResult>;
}

/**
 * Default boundary adapter while the backend token-based invitation endpoints
 * (GET /api/v1/auth/invitations/:token and token-based accept) are not yet finalized.
 * Never fabricates preview data or successful acceptance.
 */
export const unconfiguredInvitationService: InvitationService = {
  previewInvitation: (): Promise<InvitationPreviewResult> =>
    Promise.resolve({
      status: 'integration_unavailable',
      message:
        'Invitation token preview is not yet connected to the backend API. Ask your administrator or team lead once the token invitation endpoint is enabled.',
    }),
  acceptInvitation: (): Promise<AcceptInvitationByTokenResult> =>
    Promise.resolve({
      status: 'integration_unavailable',
      message:
        'Token-based invitation acceptance is not yet connected to the backend API.',
    }),
};

interface ApiErrorPayload {
  code?: string;
  message?: string;
  error?: {
    code?: string;
    message?: string;
  };
}

function extractApiError(
  payload: ApiErrorPayload | null,
  fallbackMessage: string,
): { code: string; message: string } {
  return {
    code: payload?.error?.code ?? payload?.code ?? 'UNKNOWN_ERROR',
    message: payload?.error?.message ?? payload?.message ?? fallbackMessage,
  };
}

export const apiInvitationService: InvitationService = {
  async previewInvitation(
    token: string,
    signal?: AbortSignal,
  ): Promise<InvitationPreviewResult> {
    const trimmed = token.trim();
    if (!trimmed) {
      return {
        status: 'invalid',
        message: 'This invitation link is missing a valid invitation token.',
      };
    }

    const { apiBaseUrl } = getWebEnv();
    const response = await fetch(
      `${apiBaseUrl}/api/v1/auth/invitations/${encodeURIComponent(trimmed)}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      },
    );

    const raw = (await response.json().catch(() => null)) as
      | (InvitationPreviewResponse & { data?: InvitationPreviewResponse })
      | ApiErrorPayload
      | null;

    if (!response.ok) {
      const err = extractApiError(
        raw as ApiErrorPayload | null,
        `Unable to load invitation details (HTTP ${response.status}).`,
      );
      return { status: 'error', message: err.message };
    }

    const unwrapped =
      raw && typeof raw === 'object' && 'data' in raw && raw.data
        ? raw.data
        : (raw as InvitationPreviewResponse | null);

    if (!unwrapped || typeof unwrapped !== 'object' || !('status' in unwrapped)) {
      return {
        status: 'error',
        message: 'Malformed invitation preview response from server.',
      };
    }

    return unwrapped;
  },

  async acceptInvitation(
    request: AcceptInvitationByTokenRequest,
    signal?: AbortSignal,
  ): Promise<AcceptInvitationByTokenResult> {
    const { apiBaseUrl } = getWebEnv();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${request.idToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (request.idempotencyKey) {
      headers['Idempotency-Key'] = request.idempotencyKey;
    }

    const response = await fetch(`${apiBaseUrl}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ token: request.token }),
      signal,
    });

    const raw = (await response.json().catch(() => null)) as
      | (AcceptInvitationResponse & { data?: AcceptInvitationResponse })
      | ApiErrorPayload
      | null;

    if (!response.ok) {
      const err = extractApiError(
        raw as ApiErrorPayload | null,
        `Unable to accept invitation (HTTP ${response.status}).`,
      );

      if (err.code === 'INVITATION_EMAIL_MISMATCH') {
        return { status: 'wrong_email', message: err.message };
      }
      if (err.code === 'INVITATION_EXPIRED') {
        return { status: 'expired', message: err.message };
      }
      if (
        err.code === 'INVITATION_ALREADY_ACCEPTED' ||
        err.code === 'MEMBERSHIP_ALREADY_ACTIVE'
      ) {
        return { status: 'already_accepted', message: err.message };
      }
      if (
        err.code === 'INVITATION_NOT_FOUND' ||
        err.code === 'INVITATION_REVOKED' ||
        err.code === 'INVALID_INVITATION_TOKEN'
      ) {
        return { status: 'invalid', message: err.message };
      }
      return { status: 'error', message: err.message };
    }

    const unwrapped =
      raw && typeof raw === 'object' && 'data' in raw && raw.data
        ? raw.data
        : (raw as AcceptInvitationResponse | null);

    if (!unwrapped || typeof unwrapped !== 'object' || !('membership' in unwrapped)) {
      return {
        status: 'error',
        message: 'Malformed invitation acceptance response from server.',
      };
    }

    return {
      status: 'accepted',
      membership: unwrapped.membership,
      activatedAt: unwrapped.activatedAt,
    };
  },
};
