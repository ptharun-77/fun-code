import type { Membership, Role } from '@fun-code/contracts';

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
