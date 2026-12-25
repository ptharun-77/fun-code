import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { LearningSignalInput } from './ai.schemas';

export type SignalConfidenceLabel = 'LOW' | 'MODERATE' | 'HIGH';

export interface LearningSignalResponse {
  eventId: string;
  recorded: boolean;
  mode: 'COACHING' | 'HUMAN_REVIEW_SIGNAL';
  coachingPrompt?: string;
  confidenceLabel?: SignalConfidenceLabel;
  explanation?: string;
  autoPenaltyApplied: false;
}

@Injectable()
export class AiSignalsService {
  constructor(private readonly firestore: FirestoreService) {}

  async processSignal(
    tenantId: string,
    userId: string,
    input: LearningSignalInput,
  ): Promise<LearningSignalResponse> {
    const col = this.firestore.collection('activityEvents');
    const docRef = col.doc();
    const serverTs = this.firestore.serverTimestamp();
    const isReviewMode =
      input.taskMode === 'ASSESSMENT' || input.taskMode === 'CONTEST';

    if (!isReviewMode) {
      await docRef.set({
        id: docRef.id,
        tenantId,
        userId,
        category: 'LEARNING_SIGNAL',
        eventType: input.eventType,
        sizeBucket: input.sizeBucket,
        problemId: input.problemId,
        taskMode: input.taskMode,
        occurredAt: input.timestamp,
        autoPenaltyApplied: false,
        createdAt: serverTs,
        updatedAt: serverTs,
      });

      return {
        eventId: docRef.id,
        recorded: true,
        mode: 'COACHING',
        coachingPrompt: this.buildGentleCoachingPrompt(input),
        autoPenaltyApplied: false,
      };
    }

    if (input.taskMode === 'ASSESSMENT') {
      if (!input.assessmentId || !input.attemptId) {
        throw new BadRequestException({
          code: 'ASSESSMENT_SIGNAL_CONTEXT_REQUIRED',
          message:
            'Assessment integrity signals require both assessmentId and attemptId.',
        });
      }

      const assessmentSnap = await this.firestore
        .collection('assessments')
        .doc(input.assessmentId)
        .get();
      if (
        !assessmentSnap.exists ||
        assessmentSnap.data()?.['tenantId'] !== tenantId
      ) {
        throw new NotFoundException({
          code: 'ASSESSMENT_NOT_FOUND',
          message: `Assessment "${input.assessmentId}" not found in tenant`,
        });
      }

      const attemptSnap = await this.firestore
        .collection('assessmentAttempts')
        .doc(input.attemptId)
        .get();
      const attemptData = attemptSnap.data() ?? {};
      if (!attemptSnap.exists) {
        throw new NotFoundException({
          code: 'ATTEMPT_NOT_FOUND',
          message: `Assessment attempt "${input.attemptId}" not found`,
        });
      }
      if (
        attemptData['tenantId'] !== tenantId ||
        attemptData['uid'] !== userId ||
        attemptData['assessmentId'] !== input.assessmentId
      ) {
        throw new ForbiddenException({
          code: 'ATTEMPT_ASSOCIATION_MISMATCH',
          message:
            'Attempt does not belong to the specified assessment, tenant, and user.',
        });
      }
    }

    const confidenceLabel = this.computeNeutralConfidence(input);
    const explanation = this.buildNeutralExplanation(input);

    await docRef.set({
      id: docRef.id,
      tenantId,
      userId,
      category: 'INTEGRITY_REVIEW_SIGNAL',
      eventType: input.eventType,
      sizeBucket: input.sizeBucket,
      problemId: input.problemId,
      ...(input.assessmentId ? { assessmentId: input.assessmentId } : {}),
      ...(input.attemptId ? { attemptId: input.attemptId } : {}),
      taskMode: input.taskMode,
      occurredAt: input.timestamp,
      confidenceLabel,
      explanation,
      reviewStatus: 'PENDING_HUMAN_REVIEW',
      autoPenaltyApplied: false,
      createdAt: serverTs,
      updatedAt: serverTs,
    });

    return {
      eventId: docRef.id,
      recorded: true,
      mode: 'HUMAN_REVIEW_SIGNAL',
      confidenceLabel,
      explanation,
      autoPenaltyApplied: false,
    };
  }

  private buildGentleCoachingPrompt(input: LearningSignalInput): string {
    if (input.eventType === 'PASTE' && input.sizeBucket === 'LARGE') {
      return 'I noticed a large block of code was added. Before submitting, can you explain what the main loop or logic does and trace it on the sample input?';
    }
    if (input.eventType === 'RAPID_INSERT') {
      return 'A lot of code appeared quickly — want to walk through each step together or check the edge cases?';
    }
    if (input.eventType === 'RUN_NO_EDIT') {
      return 'Running the same code again without changes? Let’s inspect the latest output and pick one hypothesis to test.';
    }
    return 'Nice momentum! Try summarizing your current approach in one sentence before your next run.';
  }

  private computeNeutralConfidence(
    input: LearningSignalInput,
  ): SignalConfidenceLabel {
    if (input.eventType === 'PASTE' && input.sizeBucket === 'LARGE') {
      return 'HIGH';
    }
    if (
      (input.eventType === 'PASTE' || input.eventType === 'RAPID_INSERT') &&
      input.sizeBucket === 'MEDIUM'
    ) {
      return 'MODERATE';
    }
    return 'LOW';
  }

  private buildNeutralExplanation(input: LearningSignalInput): string {
    return `Logged ${input.eventType} (${input.sizeBucket}) event during ${input.taskMode} for human review. This signal is contextual evidence only and does not determine misconduct or deduct marks.`;
  }
}
