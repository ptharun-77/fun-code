import type { Role } from '@fun-code/contracts';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import type {
  ContestScope,
  CreateContestInput,
  UpdateLeaderboardScoreInput,
} from './competition.schemas';
import { LeaderboardRedisStore } from './leaderboard-redis.store';

export interface ContestRecord extends CreateContestInput {
  id: string;
  tenantId: string;
  status: 'SCHEDULED' | 'LIVE' | 'FINALIZED';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContestParticipantRecord {
  id: string;
  contestId: string;
  tenantId: string;
  userId: string;
  displayName: string;
  score: number;
  penaltyMinutes: number;
  registeredAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  collegeName?: string;
  score: number;
}

export interface LeaderboardDeltaEvent {
  scope: string;
  timeframe: string;
  version: number;
  changed: LeaderboardEntry[];
  updatedAt: string;
}

export interface LeaderboardSnapshotResponse {
  scope: string;
  timeframe: string;
  version: number;
  source: 'redis' | 'firestore_snapshot';
  entries: LeaderboardEntry[];
  nextCursor: string | null;
}

@Injectable()
export class CompetitionService {
  private readonly versions = new Map<string, number>();

  constructor(
    private readonly firestore: FirestoreService,
    private readonly redisStore: LeaderboardRedisStore,
    @Optional() private readonly realtimeGateway?: RealtimeGateway,
    @Optional() private readonly auditLogService?: AuditLogService,
  ) {}

  private isPlatformAdminRole(role?: string): boolean {
    return role === 'SUPER_ADMIN' || role === 'PLATFORM_ADMIN';
  }

  async createContest(
    tenantId: string,
    actorUid: string,
    input: CreateContestInput,
    actorRole?: Role,
  ): Promise<ContestRecord> {
    if (input.scope === 'GLOBAL' && !this.isPlatformAdminRole(actorRole)) {
      throw new ForbiddenException({
        code: 'GLOBAL_CONTEST_REQUIRES_PLATFORM_ROLE',
        message: 'Only SUPER_ADMIN or PLATFORM_ADMIN can create global contests.',
      });
    }

    const docRef = this.firestore.collection('contests').doc();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const record: ContestRecord = {
      id: docRef.id,
      tenantId,
      status: 'SCHEDULED',
      createdBy: actorUid,
      ...input,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await docRef.set({
      ...record,
      createdAt: serverTs,
      updatedAt: serverTs,
    });

    this.realtimeGateway?.server?.emit('contest.started', {
      contestId: record.id,
      tenantId,
      title: record.title,
      scope: record.scope,
      startAt: record.startAt,
    });

    return record;
  }

  async listContests(tenantId: string): Promise<ContestRecord[]> {
    const col = this.firestore.collection('contests');
    const [globalSnap, tenantSnap] = await Promise.all([
      col.where('scope', '==', 'GLOBAL').limit(100).get(),
      col.where('tenantId', '==', tenantId).limit(100).get(),
    ]);

    const seen = new Set<string>();
    const results: ContestRecord[] = [];
    for (const snap of [...globalSnap.docs, ...tenantSnap.docs]) {
      if (seen.has(snap.id)) continue;
      seen.add(snap.id);
      const data = snap.data();
      results.push({
        ...data,
        id: snap.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
      } as ContestRecord);
    }
    return results;
  }

  async registerParticipant(
    tenantId: string,
    userId: string,
    displayName: string,
    contestId: string,
  ): Promise<ContestParticipantRecord> {
    const contest = await this.requireContest(tenantId, contestId);
    const participantId = `${contest.id}_${userId}`;
    const docRef = this.firestore
      .collection('contestParticipants')
      .doc(participantId);
    const nowIso = new Date().toISOString();

    const record: ContestParticipantRecord = {
      id: participantId,
      contestId: contest.id,
      tenantId,
      userId,
      displayName,
      score: 0,
      penaltyMinutes: 0,
      registeredAt: nowIso,
    };

    await docRef.set(record, { merge: true });
    return record;
  }

  async finalizeContest(
    tenantId: string,
    contestId: string,
  ): Promise<ContestRecord> {
    const contest = await this.requireContest(tenantId, contestId);
    const nowIso = new Date().toISOString();

    await this.firestore
      .collection('contests')
      .doc(contestId)
      .set(
        {
          status: 'FINALIZED',
          updatedAt: this.firestore.serverTimestamp(),
        },
        { merge: true },
      );

    this.realtimeGateway?.server?.emit('contest.ended', {
      contestId,
      tenantId,
      endedAt: nowIso,
    });

    return { ...contest, status: 'FINALIZED', updatedAt: nowIso };
  }

  buildRedisKey(tenantId: string, scope: string, timeframe: string): string {
    return scope.toLowerCase() === 'global'
      ? `lb:global:${timeframe}`
      : `lb:${tenantId}:${scope.toLowerCase()}:${timeframe}`;
  }

  async updateLeaderboardScore(
    tenantId: string,
    input: UpdateLeaderboardScoreInput,
    actor?: { uid: string; role: Role },
  ): Promise<LeaderboardDeltaEvent> {
    const isPlatformAdmin = this.isPlatformAdminRole(actor?.role);

    // Non-platform roles cannot submit arbitrary or unverified global/user scores.
    if (actor && !isPlatformAdmin) {
      if (input.scope.toLowerCase() === 'global') {
        throw new ForbiddenException({
          code: 'GLOBAL_SCORE_SUBMISSION_FORBIDDEN',
          message:
            'Only platform administrators or verified server evaluations can update global scores.',
        });
      }
      if (!input.contestId || !input.submissionId) {
        throw new ForbiddenException({
          code: 'VERIFIED_EVALUATION_REQUIRED',
          message:
            'Leaderboard score updates require verified contestId and submissionId.',
        });
      }

      const participantSnap = await this.firestore
        .collection('contestParticipants')
        .doc(`${input.contestId}_${input.userId}`)
        .get();
      if (
        !participantSnap.exists ||
        participantSnap.data()?.['tenantId'] !== tenantId
      ) {
        throw new ForbiddenException({
          code: 'CONTEST_PARTICIPANT_INVALID',
          message: 'User is not a registered participant in this tenant contest.',
        });
      }

      const submissionSnap = await this.firestore
        .collection('submissions')
        .doc(input.submissionId)
        .get();
      const subData = submissionSnap.data();
      if (
        !submissionSnap.exists ||
        subData?.['tenantId'] !== tenantId ||
        subData['userId'] !== input.userId ||
        subData['status'] !== 'COMPLETED'
      ) {
        throw new ForbiddenException({
          code: 'SUBMISSION_VERIFICATION_FAILED',
          message:
            'Submission must exist, belong to the user and tenant, and be COMPLETED.',
        });
      }
    }

    const redisKey = this.buildRedisKey(tenantId, input.scope, input.timeframe);
    const { rank } = await this.redisStore.zadd(
      redisKey,
      input.score,
      input.userId,
    );

    const versionKey = redisKey;
    const nextVersion = (this.versions.get(versionKey) ?? 0) + 1;
    this.versions.set(versionKey, nextVersion);

    const changedEntry: LeaderboardEntry = {
      rank: rank ?? 1,
      userId: input.userId,
      displayName: input.displayName,
      collegeName: input.collegeName,
      score: input.score,
    };

    const snapshotId = redisKey.replace(/:/g, '_');
    await this.firestore
      .collection('leaderboardSnapshots')
      .doc(snapshotId)
      .set(
        {
          id: snapshotId,
          tenantId,
          scope: input.scope,
          timeframe: input.timeframe,
          version: nextVersion,
          entries: {
            [input.userId]: changedEntry,
          },
          updatedAt: this.firestore.serverTimestamp(),
        },
        { merge: true },
      );

    // Emit ONLY the changed rank/score delta with version number (never whole board!)
    const delta: LeaderboardDeltaEvent = {
      scope: input.scope,
      timeframe: input.timeframe,
      version: nextVersion,
      changed: [changedEntry],
      updatedAt: new Date().toISOString(),
    };
    this.realtimeGateway?.server?.emit('leaderboard.updated', delta);

    if (actor && this.auditLogService) {
      await this.auditLogService.record({
        tenantId,
        actorId: actor.uid,
        actorRole: actor.role,
        action: 'LEADERBOARD_SCORE_UPDATED',
        targetType: 'leaderboard',
        targetId: `${input.scope}:${input.userId}`,
        changes: {
          score: input.score,
          contestId: input.contestId,
          submissionId: input.submissionId,
        },
      });
    }

    return delta;
  }

  async getLeaderboard(
    tenantId: string,
    scope: string,
    options: {
      timeframe?: string;
      collegeId?: string;
      search?: string;
      cursor?: string;
      limit?: number;
      globalDisabledByTenant?: boolean;
      optOutUserIds?: ReadonlySet<string>;
    } = {},
  ): Promise<LeaderboardSnapshotResponse> {
    const timeframe = options.timeframe ?? 'all';
    if (
      scope.toLowerCase() === 'global' &&
      options.globalDisabledByTenant
    ) {
      throw new ForbiddenException({
        code: 'GLOBAL_LEADERBOARD_DISABLED',
        message: 'Global leaderboard is disabled for this tenant (private cohort mode).',
      });
    }

    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
    const offset = options.cursor ? Number(options.cursor) || 0 : 0;
    const redisKey = this.buildRedisKey(tenantId, scope, timeframe);
    const snapshotId = redisKey.replace(/:/g, '_');

    const snapshotDoc = await this.firestore
      .collection('leaderboardSnapshots')
      .doc(snapshotId)
      .get();
    const snapshotData = snapshotDoc.data() ?? {};
    const metadataMap = (snapshotData['entries'] ?? {}) as Record<
      string,
      Partial<LeaderboardEntry>
    >;
    const version = Number(snapshotData['version'] ?? this.versions.get(redisKey) ?? 0);

    const redisResult = await this.redisStore.zrevrangeWithScores(
      redisKey,
      offset,
      offset + limit - 1,
    );

    let entries: LeaderboardEntry[];
    let source: 'redis' | 'firestore_snapshot';

    if (redisResult.available && redisResult.entries.length > 0) {
      source = 'redis';
      entries = redisResult.entries.map((r) => ({
        rank: r.rank,
        userId: r.userId,
        displayName: metadataMap[r.userId]?.displayName ?? r.userId,
        collegeName: metadataMap[r.userId]?.collegeName,
        score: r.score,
      }));
    } else {
      // Rebuildable fallback from durable Firestore snapshot
      source = 'firestore_snapshot';
      entries = Object.values(metadataMap)
        .map((e) => ({
          rank: 0,
          userId: e.userId ?? '',
          displayName: e.displayName ?? e.userId ?? '',
          collegeName: e.collegeName,
          score: e.score ?? 0,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(offset, offset + limit)
        .map((e, i) => ({ ...e, rank: offset + i + 1 }));
    }

    // Respect student opt-out privacy preference
    const optOutSet = options.optOutUserIds;
    if (optOutSet && optOutSet.size > 0) {
      entries = entries.filter((e) => !optOutSet.has(e.userId));
    }

    if (options.collegeId) {
      const needle = options.collegeId.toLowerCase();
      entries = entries.filter((e) =>
        (e.collegeName ?? '').toLowerCase().includes(needle),
      );
    }

    if (options.search) {
      const needle = options.search.toLowerCase();
      entries = entries.filter((e) =>
        e.displayName.toLowerCase().includes(needle),
      );
    }

    return {
      scope,
      timeframe,
      version,
      source,
      entries,
      nextCursor: entries.length === limit ? String(offset + limit) : null,
    };
  }

  private async requireContest(
    tenantId: string,
    contestId: string,
  ): Promise<ContestRecord> {
    const snap = await this.firestore.collection('contests').doc(contestId).get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'CONTEST_NOT_FOUND',
        message: `Contest "${contestId}" not found`,
      });
    }
    const data = snap.data() as ContestRecord & { scope: ContestScope };
    if (data.scope !== 'GLOBAL' && data.tenantId !== tenantId) {
      throw new NotFoundException({
        code: 'CONTEST_NOT_FOUND',
        message: `Contest "${contestId}" not found in tenant`,
      });
    }
    return { ...data, id: snap.id };
  }
}
