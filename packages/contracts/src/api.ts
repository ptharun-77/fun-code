import type { Membership } from './entities.js';
import type { Role } from './enums.js';

export interface ApiErrorEnvelope {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  requestId: string;
}

/** Alias retained for compatibility. */
export type ApiErrorDetail = ApiErrorEnvelope;

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CursorPaginationResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface CursorPaginationQuery {
  cursor?: string;
  limit?: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
  timestamp: string;
  requestId?: string;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorEnvelope;
  timestamp: string;
  requestId: string;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface HealthCheckPayload {
  status: 'ok' | 'degraded';
  service: string;
  timestamp: string;
}

export interface InvitationPreviewDto {
  tenantId: string;
  tenantName: string;
  role: Role;
  invitedEmail?: string;
  expiresAt?: string;
}

export type InvitationPreviewResponse =
  | { status: 'valid'; invitation: InvitationPreviewDto }
  | { status: 'invalid'; message: string }
  | { status: 'expired'; message: string }
  | { status: 'already_accepted'; message: string };

export interface AcceptInvitationResponse {
  membership: Membership;
  activatedAt: string;
}
