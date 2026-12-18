import { SubmissionStatus, Verdict } from './enums.js';

export const SUBMISSION_EVENTS_REDIS_CHANNEL = 'funcode:submission:events';

export enum RealtimeEventName {
  CONNECTION_READY = 'connection:ready',
  SUBMISSION_STATUS = 'submission:status',
  SUBMISSION_RESULT = 'submission:result',
  NOTIFICATION = 'notification:new',
}

export interface ConnectionReadyEventPayload {
  socketId: string;
  connectedAt: string;
}

export interface SubmissionStatusEventPayload {
  submissionId: string;
  tenantId: string;
  userId?: string;
  status: SubmissionStatus;
  verdict?: Verdict;
  updatedAt: string;
  executionTimeMs?: number;
  memoryUsedKb?: number;
  errorMessage?: string;
}

export interface NotificationEventPayload {
  id: string;
  tenantId: string;
  title: string;
  message: string;
  createdAt: string;
}

export interface RealtimeEventMap {
  [RealtimeEventName.CONNECTION_READY]: ConnectionReadyEventPayload;
  [RealtimeEventName.SUBMISSION_STATUS]: SubmissionStatusEventPayload;
  [RealtimeEventName.SUBMISSION_RESULT]: SubmissionStatusEventPayload;
  [RealtimeEventName.NOTIFICATION]: NotificationEventPayload;
}
