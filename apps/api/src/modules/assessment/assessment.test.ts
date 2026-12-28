import type { Role } from '@fun-code/contracts';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FirestoreService } from '../../common/firestore/firestore.service';
import type { AuditLogService } from '../platform-ops/audit-log.service';
import { AssessmentService } from './assessment.service';

describe('AssessmentService auto-scoring', () => {
  const service = new AssessmentService(
    undefined as unknown as FirestoreService,
    undefined as unknown as AuditLogService,
  );

  it('auto-scores MCQ and OUTPUT_PREDICTION immediately and queues CODING/SHORT_ANSWER for rubric review', () => {
    const result = service.scoreAttempt(
      [
        {
          questionId: 'q1',
          type: 'MCQ',
          prompt: 'Time complexity of binary search?',
          points: 2,
          options: ['O(n)', 'O(log n)'],
          correctOptionIndex: 1,
        },
        {
          questionId: 'q2',
          type: 'OUTPUT_PREDICTION',
          prompt: 'Output of 2 + 2?',
          points: 3,
          expectedAnswer: '4',
        },
        {
          questionId: 'q3',
          type: 'CODING',
          prompt: 'Implement Two Sum',
          points: 5,
        },
      ],
      {
        q1: 1,
        q2: '4',
        q3: 'function twoSum() {}',
      },
    );

    expect(result).toEqual({
      objectiveScore: 5,
      objectiveMaxScore: 5,
      manualReviewQueued: true,
    });
  });

  it('awards 0 for incorrect MCQ answer while still tracking max score', () => {
    const result = service.scoreAttempt(
      [
        {
          questionId: 'q1',
          type: 'MCQ',
          prompt: 'Pick A',
          points: 4,
          options: ['A', 'B'],
          correctOptionIndex: 0,
        },
      ],
      { q1: 1 },
    );

    expect(result).toEqual({
      objectiveScore: 0,
      objectiveMaxScore: 4,
      manualReviewQueued: false,
    });
  });

  it('Phase 2 & 6: rejects cross-assessment integrity decisions and expired submissions', async () => {
    const setMock = vi.fn(() => Promise.resolve());
    const firestore = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          id,
          get: vi.fn(() => {
            if (name === 'activityEvents' && id === 'rev-1') {
              return Promise.resolve({
                exists: true,
                id,
                data: () => ({
                  tenantId: 't1',
                  category: 'INTEGRITY_REVIEW_SIGNAL',
                  assessmentId: 'assess-A',
                }),
              });
            }
            if (name === 'assessmentAttempts' && id === 'attempt-expired') {
              return Promise.resolve({
                exists: true,
                id,
                data: () => ({
                  id,
                  assessmentId: 'assess-A',
                  tenantId: 't1',
                  uid: 'student-1',
                  frozenVersion: 1,
                  startedAt: '2026-01-01T00:00:00.000Z',
                  expiresAt: '2026-01-01T00:15:00.000Z',
                  status: 'IN_PROGRESS',
                  answers: {},
                  objectiveScore: 0,
                  objectiveMaxScore: 0,
                  manualReviewQueued: false,
                }),
              });
            }
            return Promise.resolve({ exists: false, data: () => undefined });
          }),
          set: setMock,
        }),
      }),
    } as unknown as FirestoreService;

    const audit = { record: vi.fn(() => Promise.resolve({})) } as unknown as AuditLogService;
    const svc = new AssessmentService(firestore, audit);

    // Cross-assessment decision rejected
    await expect(
      svc.logIntegrityDecision(
        't1',
        {
          uid: 'admin-1',
          email: 'admin@funcode.local',
          displayName: 'Admin',
          accountStatus: 'ACTIVE' as never,
        },
        'COLLEGE_ADMIN' as unknown as Role,
        'assess-B',
        'rev-1',
        { decision: 'NO_ACTION', reason: 'Checking cross-assessment guard' },
      ),
    ).rejects.toThrow(ForbiddenException);

    // Expired submission rejected server-side
    await expect(
      svc.submitAttempt('t1', 'student-1', 'attempt-expired'),
    ).rejects.toThrow(BadRequestException);
    expect(setMock).toHaveBeenCalledWith({ status: 'EXPIRED' }, { merge: true });
  });
});
