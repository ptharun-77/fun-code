import {
  AccountStatus,
  type ConnectionReadyEventPayload,
  RealtimeEventName,
  Role,
  SUBMISSION_EVENTS_REDIS_CHANNEL,
  SubmissionStatus,
  type SubmissionStatusEventPayload,
  TenantStatus,
} from '@fun-code/contracts';
import { submissionStatusEventSchema } from '@fun-code/validation';
import {
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import * as admin from 'firebase-admin';
import IORedis from 'ioredis';
import type { Server, Socket } from 'socket.io';
import { FirestoreService } from '../common/firestore/firestore.service';
import { getApiEnv } from '../config/env';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';

interface VerifiedSocketData {
  uid?: string;
  globalRole?: Role;
  verifiedTenants?: Record<string, Role>;
}

export interface SubmissionSubscriptionRequest {
  tenantId: string;
  submissionId: string;
}

export interface SubmissionSubscriptionResponse {
  ok: boolean;
  room?: string;
  code?: string;
  message?: string;
}

const TENANT_STAFF_ROLES: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.PLATFORM_ADMIN,
  Role.COLLEGE_ADMIN,
  Role.COLLEGE_COORDINATOR,
  Role.MENTOR,
  Role.CONTEST_MANAGER,
]);

@WebSocketGateway({
  cors: {
    origin: '*',
  },
})
export class RealtimeGateway
  implements OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private subscriber?: IORedis;

  @WebSocketServer()
  public server?: Server;

  constructor(
    private readonly firebaseAdmin: FirebaseAdminService,
    private readonly firestore: FirestoreService,
  ) {}

  async onModuleInit(): Promise<void> {
    const env = getApiEnv();
    const subscriber = new IORedis(env.redisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 1000,
    });
    subscriber.on('error', (error: Error) => {
      this.logger.warn(`Realtime Redis subscriber warning: ${error.message}`);
    });
    subscriber.on('message', (channel: string, message: string) => {
      if (channel === SUBMISSION_EVENTS_REDIS_CHANNEL) {
        this.handleRedisSubmissionMessage(message);
      }
    });

    this.subscriber = subscriber;
    try {
      await subscriber.connect();
      await subscriber.subscribe(SUBMISSION_EVENTS_REDIS_CHANNEL);
    } catch {
      this.logger.warn(
        'Redis unavailable for submission Pub/Sub bridge; Socket.IO will still receive direct API emissions',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.subscriber) {
      return;
    }
    try {
      if (this.subscriber.status !== 'end') {
        await this.subscriber.quit();
      }
    } catch {
      this.subscriber.disconnect();
    }
  }

  handleRedisSubmissionMessage(rawMessage: string): void {
    try {
      const parsed: unknown = JSON.parse(rawMessage);
      const validated = submissionStatusEventSchema.parse(parsed);
      this.emitSubmissionUpdate(validated);
    } catch (error: unknown) {
      this.logger.warn(
        `Ignoring invalid submission event from Redis Pub/Sub: ${error instanceof Error ? error.message : 'parse error'}`,
      );
    }
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = this.extractToken(client);
    if (!token) {
      this.rejectSocket(client, 'AUTH_TOKEN_MISSING', 'Bearer token required');
      return;
    }

    const app = this.firebaseAdmin.getApp();
    if (!app) {
      this.rejectSocket(
        client,
        'FIREBASE_AUTH_UNAVAILABLE',
        'Authentication provider is not configured',
      );
      return;
    }

    let uid: string;
    try {
      const decoded = await admin.auth(app).verifyIdToken(token, true);
      uid = decoded.uid;
    } catch {
      this.rejectSocket(
        client,
        'AUTH_TOKEN_INVALID',
        'Invalid or revoked authentication token',
      );
      return;
    }

    const userSnap = await this.firestore.collection('users').doc(uid).get();
    if (!userSnap.exists) {
      this.rejectSocket(client, 'USER_NOT_FOUND', 'User profile not found');
      return;
    }

    const userData = userSnap.data() ?? {};
    const accountStatus =
      (userData['status'] as AccountStatus | undefined) ?? AccountStatus.ACTIVE;

    if (
      accountStatus === AccountStatus.SUSPENDED ||
      accountStatus === AccountStatus.LOCKED ||
      accountStatus === AccountStatus.DELETED
    ) {
      this.rejectSocket(
        client,
        `ACCOUNT_${accountStatus}`,
        'User account is disabled',
      );
      return;
    }

    const globalRole = userData['globalRole'] as Role | undefined;
    const verifiedTenants: Record<string, Role> = {};

    const requestedTenantId = this.extractTenantId(client);
    if (requestedTenantId) {
      const role = await this.verifyTenantMembership(
        uid,
        globalRole,
        requestedTenantId,
      );
      if (!role) {
        this.rejectSocket(
          client,
          'TENANT_ACCESS_DENIED',
          'Caller is not authorized for requested tenant',
        );
        return;
      }
      verifiedTenants[requestedTenantId] = role;
      await client.join(this.tenantUserRoom(requestedTenantId, uid));
    }

    const socketData = client.data as VerifiedSocketData;
    socketData.uid = uid;
    socketData.globalRole = globalRole;
    socketData.verifiedTenants = verifiedTenants;

    await client.join(this.userRoom(uid));

    const payload: ConnectionReadyEventPayload = {
      socketId: client.id,
      connectedAt: new Date().toISOString(),
    };
    client.emit(RealtimeEventName.CONNECTION_READY, payload);
  }

  @SubscribeMessage('submission:subscribe')
  async handleSubscribeSubmission(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SubmissionSubscriptionRequest,
  ): Promise<SubmissionSubscriptionResponse> {
    const socketData = client.data as VerifiedSocketData;
    const uid = socketData.uid;
    if (!uid) {
      return {
        ok: false,
        code: 'AUTH_REQUIRED',
        message: 'Socket is not authenticated',
      };
    }

    const tenantId =
      typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    const submissionId =
      typeof body.submissionId === 'string' ? body.submissionId.trim() : '';

    if (
      !tenantId ||
      !submissionId ||
      tenantId.includes('/') ||
      submissionId.includes('/')
    ) {
      return {
        ok: false,
        code: 'INVALID_SUBSCRIPTION_TARGET',
        message: 'Valid tenantId and submissionId are required',
      };
    }

    const role = await this.verifyTenantMembership(
      uid,
      socketData.globalRole,
      tenantId,
    );
    if (!role) {
      return {
        ok: false,
        code: 'TENANT_ACCESS_DENIED',
        message: 'User lacks active membership in this tenant',
      };
    }

    const submissionSnap = await this.firestore
      .collection('submissions')
      .doc(submissionId)
      .get();

    if (!submissionSnap.exists) {
      return {
        ok: false,
        code: 'SUBMISSION_NOT_FOUND',
        message: 'Submission was not found',
      };
    }

    const submissionData = submissionSnap.data() ?? {};
    if (submissionData['tenantId'] !== tenantId) {
      return {
        ok: false,
        code: 'TENANT_ISOLATION_VIOLATION',
        message: 'Submission does not belong to the requested tenant',
      };
    }

    const ownerId: unknown = submissionData['userId'];
    const isStaff = TENANT_STAFF_ROLES.has(role);
    if (!isStaff && ownerId !== uid) {
      return {
        ok: false,
        code: 'FORBIDDEN',
        message: 'Not authorized to subscribe to this submission',
      };
    }

    socketData.verifiedTenants = {
      ...(socketData.verifiedTenants ?? {}),
      [tenantId]: role,
    };

    const room = this.submissionRoom(tenantId, submissionId);
    await client.join(room);
    await client.join(this.tenantUserRoom(tenantId, uid));

    return { ok: true, room };
  }

  @SubscribeMessage('submission:unsubscribe')
  async handleUnsubscribeSubmission(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SubmissionSubscriptionRequest,
  ): Promise<SubmissionSubscriptionResponse> {
    const tenantId =
      typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    const submissionId =
      typeof body.submissionId === 'string' ? body.submissionId.trim() : '';

    if (!tenantId || !submissionId) {
      return { ok: false, code: 'INVALID_SUBSCRIPTION_TARGET' };
    }

    const room = this.submissionRoom(tenantId, submissionId);
    await client.leave(room);
    return { ok: true, room };
  }

  emitSubmissionUpdate(payload: SubmissionStatusEventPayload): void {
    const validated = submissionStatusEventSchema.parse(payload);
    if (!this.server) {
      return;
    }

    const rooms = [
      this.submissionRoom(validated.tenantId, validated.submissionId),
    ];
    if (validated.userId) {
      rooms.push(this.tenantUserRoom(validated.tenantId, validated.userId));
    }

    this.server
      .to(rooms)
      .emit(RealtimeEventName.SUBMISSION_STATUS, validated);

    if (validated.status === SubmissionStatus.COMPLETED) {
      this.server
        .to(rooms)
        .emit(RealtimeEventName.SUBMISSION_RESULT, validated);
    }
  }

  submissionRoom(tenantId: string, submissionId: string): string {
    return `submission:${tenantId}:${submissionId}`;
  }

  tenantUserRoom(tenantId: string, uid: string): string {
    return `tenant:${tenantId}:user:${uid}`;
  }

  userRoom(uid: string): string {
    return `user:${uid}`;
  }

  private async verifyTenantMembership(
    uid: string,
    globalRole: Role | undefined,
    tenantId: string,
  ): Promise<Role | null> {
    const tenantSnap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .get();

    if (!tenantSnap.exists) {
      return null;
    }

    const tenantStatus =
      (tenantSnap.data()?.['status'] as TenantStatus | undefined) ??
      TenantStatus.ACTIVE;

    if (
      tenantStatus !== TenantStatus.ACTIVE &&
      globalRole !== Role.SUPER_ADMIN
    ) {
      return null;
    }

    const membershipSnap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .collection('memberships')
      .doc(uid)
      .get();

    if (membershipSnap.exists) {
      const mData = membershipSnap.data() ?? {};
      if (mData['status'] !== AccountStatus.ACTIVE) {
        return null;
      }
      return (mData['role'] as Role | undefined) ?? null;
    }

    if (globalRole === Role.SUPER_ADMIN) {
      return Role.SUPER_ADMIN;
    }

    return null;
  }

  private extractToken(client: Socket): string | null {
    const authObj = client.handshake.auth as
      | Record<string, unknown>
      | undefined;
    const authToken = authObj?.['token'];
    if (typeof authToken === 'string' && authToken.trim()) {
      return authToken.replace(/^Bearer\s+/i, '').trim();
    }

    const headerAuth = client.handshake.headers['authorization'];
    if (typeof headerAuth === 'string') {
      const [scheme, token] = headerAuth.split(' ');
      if (scheme?.toLowerCase() === 'bearer' && token?.trim()) {
        return token.trim();
      }
    }

    return null;
  }

  private extractTenantId(client: Socket): string | null {
    const authObj = client.handshake.auth as
      | Record<string, unknown>
      | undefined;
    const authTenant = authObj?.['tenantId'];
    if (typeof authTenant === 'string' && authTenant.trim()) {
      return authTenant.trim();
    }

    const headerTenant = client.handshake.headers['x-tenant-id'];
    if (typeof headerTenant === 'string' && headerTenant.trim()) {
      return headerTenant.trim();
    }

    return null;
  }

  private rejectSocket(client: Socket, code: string, message: string): void {
    this.logger.warn(`Rejected WebSocket ${client.id}: ${code}`);
    client.emit('auth:error', { code, message });
    client.disconnect(true);
  }
}
