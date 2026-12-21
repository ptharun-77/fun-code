import { Injectable } from '@nestjs/common';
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
