import { describe, expect, it } from 'vitest';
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
});
