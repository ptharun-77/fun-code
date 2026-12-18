import {
  AccountStatus,
  RealtimeEventName,
  Role,
  SubmissionStatus,
  TenantStatus,
  Verdict,
} from '@fun-code/contracts';
import * as admin from 'firebase-admin';
import type { Server, Socket } from 'socket.io';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../common/firestore/firestore.service';
import type { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { RealtimeGateway } from './realtime.gateway';

function createMockSocket(params: {
  id?: string;
  token?: string;
  tenantId?: string;
}) {
  const joinedRooms = new Set<string>();
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const disconnectMock = vi.fn();

  const socket = {
    id: params.id ?? 'sock-1',
    data: {},
    handshake: {
      auth: {
        ...(params.token ? { token: params.token } : {}),
        ...(params.tenantId ? { tenantId: params.tenantId } : {}),
      },
      headers: {},
    },
    join: vi.fn((room: string) => {
      joinedRooms.add(room);
      return Promise.resolve();
    }),
    leave: vi.fn((room: string) => {
      joinedRooms.delete(room);
      return Promise.resolve();
    }),
    emit: vi.fn((event: string, payload: unknown) => {
      emitted.push({ event, payload });
      return true;
    }),
    disconnect: disconnectMock,
  } as unknown as Socket;

  return { socket, joinedRooms, emitted, disconnectMock };
}

describe('RealtimeGateway authentication, room authorization & events', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createGatewayHarness() {
    const users = new Map<string, Record<string, unknown>>([
      ['stu-a', { status: AccountStatus.ACTIVE }],
      ['stu-b', { status: AccountStatus.ACTIVE }],
      ['admin-1', { status: AccountStatus.ACTIVE }],
      ['suspended-u', { status: AccountStatus.SUSPENDED }],
    ]);

    const tenants = new Map<string, Record<string, unknown>>([
      ['t1', { status: TenantStatus.ACTIVE }],
      ['t2', { status: TenantStatus.ACTIVE }],
    ]);

    const memberships = new Map<string, Record<string, unknown>>([
      ['t1/stu-a', { role: Role.STUDENT, status: AccountStatus.ACTIVE }],
      ['t1/stu-b', { role: Role.STUDENT, status: AccountStatus.ACTIVE }],
      ['t1/admin-1', { role: Role.COLLEGE_ADMIN, status: AccountStatus.ACTIVE }],
    ]);

    const submissions = new Map<string, Record<string, unknown>>([
      ['sub-1', { tenantId: 't1', userId: 'stu-a' }],
      ['sub-t2', { tenantId: 't2', userId: 'stu-a' }],
    ]);

    const firestore = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: () => {
            if (name === 'users') {
              return Promise.resolve({
                exists: users.has(id),
                data: () => users.get(id),
              });
            }
            if (name === 'tenants') {
              return Promise.resolve({
                exists: tenants.has(id),
                data: () => tenants.get(id),
              });
            }
            if (name === 'submissions') {
              return Promise.resolve({
                exists: submissions.has(id),
                data: () => submissions.get(id),
              });
            }
            return Promise.resolve({ exists: false });
          },
          collection: () => ({
            doc: (uid: string) => ({
              get: () =>
                Promise.resolve({
                  exists: memberships.has(`${id}/${uid}`),
                  data: () => memberships.get(`${id}/${uid}`),
                }),
            }),
          }),
        }),
      }),
    } as unknown as FirestoreService;

    const firebaseAdmin = {
      getApp: () => ({ name: '[DEFAULT]' }) as admin.app.App,
    } as unknown as FirebaseAdminService;

    const gateway = new RealtimeGateway(firebaseAdmin, firestore);

    const serverEmitMock = vi.fn();
    const toMock = vi.fn(() => ({ emit: serverEmitMock }));
    gateway.server = {
      to: toMock,
    } as unknown as Server;

    return { gateway, toMock, serverEmitMock };
  }

  it('rejects unauthenticated, revoked, or suspended socket connections', async () => {
    const { gateway } = createGatewayHarness();
    const verifyIdToken = vi.fn();
    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken,
    } as unknown as admin.auth.Auth);

    // Missing token
    const missing = createMockSocket({});
    await gateway.handleConnection(missing.socket);
    expect(missing.disconnectMock).toHaveBeenCalledWith(true);
    expect(missing.emitted[0]?.event).toBe('auth:error');

    // Invalid/revoked token
    verifyIdToken.mockRejectedValueOnce(new Error('auth/id-token-revoked'));
    const revoked = createMockSocket({ token: 'revoked-jwt' });
    await gateway.handleConnection(revoked.socket);
    expect(verifyIdToken).toHaveBeenCalledWith('revoked-jwt', true);
    expect(revoked.disconnectMock).toHaveBeenCalledWith(true);

    // Suspended account
    verifyIdToken.mockResolvedValueOnce({ uid: 'suspended-u' });
    const suspended = createMockSocket({ token: 'valid-jwt' });
    await gateway.handleConnection(suspended.socket);
    expect(suspended.disconnectMock).toHaveBeenCalledWith(true);
  }, 15_000);

  it('authorizes tenant-scoped submission subscriptions and isolates cross-tenant/unauthorized sockets', async () => {
    const { gateway } = createGatewayHarness();
    const verifyIdToken = vi.fn();
    vi.spyOn(admin, 'auth').mockReturnValue({
      verifyIdToken,
    } as unknown as admin.auth.Auth);

    // Student A connects cleanly with tenant t1
    verifyIdToken.mockResolvedValueOnce({ uid: 'stu-a' });
    const sockA = createMockSocket({
      id: 'sock-a',
      token: 'jwt-a',
      tenantId: 't1',
    });
    await gateway.handleConnection(sockA.socket);
    expect(sockA.joinedRooms.has('user:stu-a')).toBe(true);
    expect(sockA.joinedRooms.has('tenant:t1:user:stu-a')).toBe(true);
    expect(sockA.emitted[0]?.event).toBe(RealtimeEventName.CONNECTION_READY);

    // Student A can subscribe to their own submission in t1
    const subOwn = await gateway.handleSubscribeSubmission(sockA.socket, {
      tenantId: 't1',
      submissionId: 'sub-1',
    });
    expect(subOwn.ok).toBe(true);
    expect(sockA.joinedRooms.has('submission:t1:sub-1')).toBe(true);

    // Student A cannot subscribe to cross-tenant submission sub-t2 using t1
    const subCrossTenant = await gateway.handleSubscribeSubmission(
      sockA.socket,
      {
        tenantId: 't1',
        submissionId: 'sub-t2',
      },
    );
    expect(subCrossTenant.ok).toBe(false);
    expect(subCrossTenant.code).toBe('TENANT_ISOLATION_VIOLATION');

    // Student B cannot subscribe to Student A's submission
    verifyIdToken.mockResolvedValueOnce({ uid: 'stu-b' });
    const sockB = createMockSocket({
      id: 'sock-b',
      token: 'jwt-b',
      tenantId: 't1',
    });
    await gateway.handleConnection(sockB.socket);
    const subForbidden = await gateway.handleSubscribeSubmission(sockB.socket, {
      tenantId: 't1',
      submissionId: 'sub-1',
    });
    expect(subForbidden.ok).toBe(false);
    expect(subForbidden.code).toBe('FORBIDDEN');

    // College Admin in t1 can subscribe to Student A's submission in t1
    verifyIdToken.mockResolvedValueOnce({ uid: 'admin-1' });
    const sockAdmin = createMockSocket({
      id: 'sock-admin',
      token: 'jwt-admin',
      tenantId: 't1',
    });
    await gateway.handleConnection(sockAdmin.socket);
    const subAdmin = await gateway.handleSubscribeSubmission(sockAdmin.socket, {
      tenantId: 't1',
      submissionId: 'sub-1',
    });
    expect(subAdmin.ok).toBe(true);
  });

  it('emits QUEUED, processing, COMPLETED, and failed submission events to authorized rooms only', () => {
    const { gateway, toMock, serverEmitMock } = createGatewayHarness();

    gateway.emitSubmissionUpdate({
      submissionId: 'sub-1',
      tenantId: 't1',
      userId: 'stu-a',
      status: SubmissionStatus.QUEUED,
      updatedAt: '2026-12-17T00:00:00.000Z',
    });

    expect(toMock).toHaveBeenCalledWith([
      'submission:t1:sub-1',
      'tenant:t1:user:stu-a',
    ]);
    expect(serverEmitMock).toHaveBeenCalledWith(
      RealtimeEventName.SUBMISSION_STATUS,
      expect.objectContaining({ status: SubmissionStatus.QUEUED }),
    );

    // Processing state
    serverEmitMock.mockClear();
    gateway.emitSubmissionUpdate({
      submissionId: 'sub-1',
      tenantId: 't1',
      userId: 'stu-a',
      status: SubmissionStatus.RUNNING,
      updatedAt: '2026-12-17T00:00:01.000Z',
    });
    expect(serverEmitMock).toHaveBeenCalledTimes(1);
    expect(serverEmitMock).toHaveBeenCalledWith(
      RealtimeEventName.SUBMISSION_STATUS,
      expect.objectContaining({ status: SubmissionStatus.RUNNING }),
    );

    // Completed / failed state emits both SUBMISSION_STATUS and SUBMISSION_RESULT
    serverEmitMock.mockClear();
    gateway.emitSubmissionUpdate({
      submissionId: 'sub-1',
      tenantId: 't1',
      userId: 'stu-a',
      status: SubmissionStatus.COMPLETED,
      verdict: Verdict.SYSTEM_ERROR,
      errorMessage: 'Sandbox failed',
      updatedAt: '2026-12-17T00:00:02.000Z',
    });
    expect(serverEmitMock).toHaveBeenCalledTimes(2);
    expect(serverEmitMock).toHaveBeenCalledWith(
      RealtimeEventName.SUBMISSION_STATUS,
      expect.objectContaining({
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.SYSTEM_ERROR,
      }),
    );
    expect(serverEmitMock).toHaveBeenCalledWith(
      RealtimeEventName.SUBMISSION_RESULT,
      expect.objectContaining({
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.SYSTEM_ERROR,
      }),
    );

    // Redis Pub/Sub bridge forwards validated judge-worker events to Socket.IO rooms
    serverEmitMock.mockClear();
    gateway.handleRedisSubmissionMessage(
      JSON.stringify({
        submissionId: 'sub-1',
        tenantId: 't1',
        userId: 'stu-a',
        status: SubmissionStatus.TESTING,
        updatedAt: '2026-12-17T00:00:03.000Z',
      }),
    );
    expect(serverEmitMock).toHaveBeenCalledWith(
      RealtimeEventName.SUBMISSION_STATUS,
      expect.objectContaining({ status: SubmissionStatus.TESTING }),
    );
  });
});
