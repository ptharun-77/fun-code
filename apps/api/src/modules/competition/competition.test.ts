import type { Role } from '@fun-code/contracts';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { RealtimeGateway } from '../../realtime/realtime.gateway';
import { CompetitionService } from './competition.service';
import type { LeaderboardRedisStore } from './leaderboard-redis.store';

describe('CompetitionService leaderboards', () => {
  it('ranks 3 users via Redis sorted set and broadcasts ONLY the changed delta with version number', async () => {
    const sorted = new Map<string, number>();
    const snapshotEntries: Record<string, Record<string, unknown>> = {};
    const emitted: Array<{ event: string; payload: unknown }> = [];

    const mockRedis = {
      zadd: vi.fn((_k: string, score: number, member: string) => {
        sorted.set(member, score);
        const ordered = Array.from(sorted.entries()).sort((a, b) => b[1] - a[1]);
        const idx = ordered.findIndex(([id]) => id === member);
        return Promise.resolve({ available: true, rank: idx + 1 });
      }),
      zrevrangeWithScores: vi.fn(() => {
        const ordered = Array.from(sorted.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([userId, score], i) => ({ userId, score, rank: i + 1 }));
        return Promise.resolve({ available: true, entries: ordered });
      }),
    } as unknown as LeaderboardRedisStore;

    const mockFirestore = {
      collection: () => ({
        doc: (id: string) => ({
          set: vi.fn((data: { entries?: Record<string, Record<string, unknown>> }) => {
            snapshotEntries[id] = { ...(snapshotEntries[id] ?? {}), ...(data.entries ?? {}) };
            return Promise.resolve();
          }),
          get: vi.fn(() =>
            Promise.resolve({
              exists: Boolean(snapshotEntries[id]),
              data: () => ({ version: 3, entries: snapshotEntries[id] ?? {} }),
            }),
          ),
        }),
      }),
      serverTimestamp: () => 'TS',
    } as unknown as FirestoreService;

    const mockGateway = {
      server: {
        emit: (event: string, payload: unknown) => {
          emitted.push({ event, payload });
        },
      },
    } as unknown as RealtimeGateway;

    const service = new CompetitionService(mockFirestore, mockRedis, mockGateway);

    await service.updateLeaderboardScore('t1', {
      userId: 'u1',
      displayName: 'Adhiraj',
      collegeName: 'MIT',
      score: 120,
      scope: 'college',
      timeframe: 'all',
    });
    await service.updateLeaderboardScore('t1', {
      userId: 'u2',
      displayName: 'Vandana',
      collegeName: 'MIT',
      score: 250,
      scope: 'college',
      timeframe: 'all',
    });
    await service.updateLeaderboardScore('t1', {
      userId: 'u3',
      displayName: 'Tharun',
      collegeName: 'MIT',
      score: 180,
      scope: 'college',
      timeframe: 'all',
    });

    // Each broadcast carries ONLY 1 changed entry with incrementing version
    expect(emitted).toHaveLength(3);
    expect(emitted[2]?.event).toBe('leaderboard.updated');
    const lastDelta = emitted[2]?.payload as { version: number; changed: unknown[] };
    expect(lastDelta.version).toBe(3);
    expect(lastDelta.changed).toHaveLength(1);

    const board = await service.getLeaderboard('t1', 'college', { timeframe: 'all' });
    expect(board.source).toBe('redis');
    expect(board.entries.map((e) => e.userId)).toEqual(['u2', 'u3', 'u1']);
  });

  it('blocks global leaderboard when disabled by tenant admin', async () => {
    const service = new CompetitionService(
      undefined as unknown as FirestoreService,
      undefined as unknown as LeaderboardRedisStore,
    );
    await expect(
      service.getLeaderboard('t1', 'global', { globalDisabledByTenant: true }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('Phase 4: blocks college admin from creating GLOBAL contest and unverified score updates', async () => {
    const service = new CompetitionService(
      undefined as unknown as FirestoreService,
      undefined as unknown as LeaderboardRedisStore,
    );

    await expect(
      service.createContest(
        't1',
        'college-admin-1',
        {
          title: 'Fake Global Contest',
          scope: 'GLOBAL',
          startAt: '2026-12-26T00:00:00Z',
          endAt: '2026-12-26T02:00:00Z',
          durationMinutes: 120,
          problemSet: ['p1'],
          penaltyMinutesPerWrong: 10,
          tieBreakRule: 'SCORE_THEN_TIME',
          aiPolicy: 'DISABLED',
        },
        'COLLEGE_ADMIN' as unknown as Role,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.updateLeaderboardScore(
        't1',
        {
          userId: 'other-user',
          displayName: 'Other User',
          score: 9999,
          scope: 'global',
          timeframe: 'all',
        },
        { uid: 'manager-1', role: 'CONTEST_MANAGER' as unknown as Role },
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
