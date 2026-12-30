import { Role } from '@fun-code/contracts';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { AuditLogService } from '../platform-ops/audit-log.service';
import type {
  AssessmentQuestion,
  AssignmentAiPolicy,
  AutosaveAttemptInput,
  CreateAssessmentInput,
  CreateAssignmentInput,
  ExtendAssignmentInput,
  IntegrityDecisionInput,
} from './assessment.schemas';

export interface AssignmentRecord extends CreateAssignmentInput {
  id: string;
  tenantId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssessmentRecord {
  id: string;
  tenantId: string;
  title: string;
  durationMinutes: number;
  aiPolicy: AssignmentAiPolicy;
  integritySignalsEnabled: string[];
  version: number;
  questions: AssessmentQuestion[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssessmentAttemptRecord {
  id: string;
  assessmentId: string;
  tenantId: string;
  uid: string;
  frozenVersion: number;
  startedAt: string;
  expiresAt: string;
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'EXPIRED';
  answers: Record<string, unknown>;
  objectiveScore: number;
  objectiveMaxScore: number;
  manualReviewQueued: boolean;
  submittedAt?: string;
}

export interface IntegrityReviewRecord {
  id: string;
  assessmentId: string;
  attemptId?: string;
  problemId?: string;
  tenantId: string;
  userId: string;
  eventType: string;
  sizeBucket: string;
  confidenceLabel: string;
  explanation: string;
  reviewStatus: string;
  decision?: IntegrityDecisionInput['decision'];
  decisionReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

@Injectable()
export class AssessmentService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly auditLogService: AuditLogService,
  ) {}

  // --- Assignments ---

  async createAssignment(
    tenantId: string,
    actorUid: string,
    input: CreateAssignmentInput,
  ): Promise<AssignmentRecord> {
    const docRef = this.firestore.collection('assignments').doc();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const record: AssignmentRecord = {
      id: docRef.id,
      tenantId,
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

    return record;
  }

  async listAssignments(tenantId: string): Promise<AssignmentRecord[]> {
    const snap = await this.firestore
      .collection('assignments')
      .where('tenantId', '==', tenantId)
      .limit(100)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        createdAt: this.firestore.normalizeTimestamp(data['createdAt']),
        updatedAt: this.firestore.normalizeTimestamp(data['updatedAt']),
      } as AssignmentRecord;
    });
  }

  async extendAssignment(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    assignmentId: string,
    input: ExtendAssignmentInput,
  ): Promise<AssignmentRecord> {
    const docRef = this.firestore.collection('assignments').doc(assignmentId);
    const snap = await docRef.get();
    if (!snap.exists || snap.data()?.['tenantId'] !== tenantId) {
      throw new NotFoundException({
        code: 'ASSIGNMENT_NOT_FOUND',
        message: `Assignment "${assignmentId}" not found`,
      });
    }

    const previousDueAt = String(snap.data()?.['dueAt'] ?? '');
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    await docRef.set(
      {
        dueAt: input.newDueAt,
        updatedAt: serverTs,
      },
      { merge: true },
    );

    await this.auditLogService.record({
      tenantId,
      actorId: auth.uid,
      actorRole: role,
      action: 'ASSIGNMENT_DEADLINE_EXTENDED',
      targetType: 'assignment',
      targetId: assignmentId,
      changes: {
        previousDueAt,
        newDueAt: input.newDueAt,
        reason: input.reason,
      },
    });

    return {
      ...(snap.data() as AssignmentRecord),
      id: snap.id,
      dueAt: input.newDueAt,
      updatedAt: nowIso,
    };
  }

  // --- Timed Assessments ---

  async createAssessment(
    tenantId: string,
    actorUid: string,
    input: CreateAssessmentInput,
  ): Promise<AssessmentRecord> {
    const docRef = this.firestore.collection('assessments').doc();
    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();

    const record: AssessmentRecord = {
      id: docRef.id,
      tenantId,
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

    return record;
  }

  async startAttempt(
    tenantId: string,
    uid: string,
    assessmentId: string,
  ): Promise<{ attempt: AssessmentAttemptRecord; policyNotice: { durationMinutes: number; aiPolicy: AssignmentAiPolicy; integritySignalsEnabled: string[] } }> {
    const assessment = await this.requireAssessment(tenantId, assessmentId);
    const nowMs = Date.now();
    const startedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(
      nowMs + assessment.durationMinutes * 60_000,
    ).toISOString();

    const docRef = this.firestore.collection('assessmentAttempts').doc();
    const attempt: AssessmentAttemptRecord = {
      id: docRef.id,
      assessmentId: assessment.id,
      tenantId,
      uid,
      frozenVersion: assessment.version,
      startedAt,
      expiresAt,
      status: 'IN_PROGRESS',
      answers: {},
      objectiveScore: 0,
      objectiveMaxScore: 0,
      manualReviewQueued: false,
    };

    await docRef.set(attempt);

    return {
      attempt,
      policyNotice: {
        durationMinutes: assessment.durationMinutes,
        aiPolicy: assessment.aiPolicy,
        integritySignalsEnabled: assessment.integritySignalsEnabled,
      },
    };
  }

  async getAttempt(
    tenantId: string,
    uid: string,
    attemptId: string,
  ): Promise<AssessmentAttemptRecord> {
    return this.requireOwnedAttempt(tenantId, uid, attemptId);
  }

  async autosaveAttempt(
    tenantId: string,
    uid: string,
    attemptId: string,
    input: AutosaveAttemptInput,
  ): Promise<AssessmentAttemptRecord> {
    const attempt = await this.requireOwnedAttempt(tenantId, uid, attemptId);
    if (attempt.status !== 'IN_PROGRESS') {
      throw new BadRequestException({
        code: 'ATTEMPT_NOT_ACTIVE',
        message: 'Cannot modify a submitted or expired assessment attempt',
      });
    }

    if (Date.now() > Date.parse(attempt.expiresAt)) {
      throw new BadRequestException({
        code: 'ATTEMPT_EXPIRED',
        message: 'Server-authoritative timer has expired for this attempt',
      });
    }

    const updatedAnswers = { ...attempt.answers, ...input.answers };
    await this.firestore
      .collection('assessmentAttempts')
      .doc(attemptId)
      .set({ answers: updatedAnswers }, { merge: true });

    return { ...attempt, answers: updatedAnswers };
  }

  async submitAttempt(
    tenantId: string,
    uid: string,
    attemptId: string,
  ): Promise<AssessmentAttemptRecord> {
    const attempt = await this.requireOwnedAttempt(tenantId, uid, attemptId);
    if (attempt.status !== 'IN_PROGRESS') {
      throw new BadRequestException({
        code: 'ATTEMPT_NOT_ACTIVE',
        message: 'Assessment attempt has already been submitted or expired',
      });
    }

    if (Date.now() > Date.parse(attempt.expiresAt)) {
      await this.firestore
        .collection('assessmentAttempts')
        .doc(attemptId)
        .set({ status: 'EXPIRED' }, { merge: true });
      throw new BadRequestException({
        code: 'ATTEMPT_EXPIRED',
        message: 'Server-authoritative timer has expired; submission rejected.',
      });
    }

    const assessment = await this.requireAssessment(
      tenantId,
      attempt.assessmentId,
    );

    const { objectiveScore, objectiveMaxScore, manualReviewQueued } =
      this.scoreAttempt(assessment.questions, attempt.answers);

    const submittedAt = new Date().toISOString();

    const updated: AssessmentAttemptRecord = {
      ...attempt,
      status: 'SUBMITTED',
      objectiveScore,
      objectiveMaxScore,
      manualReviewQueued,
      submittedAt,
    };

    await this.firestore
      .collection('assessmentAttempts')
      .doc(attemptId)
      .set(updated, { merge: true });

    return updated;
  }

  scoreAttempt(
    questions: AssessmentQuestion[],
    answers: Record<string, unknown>,
  ): {
    objectiveScore: number;
    objectiveMaxScore: number;
    manualReviewQueued: boolean;
  } {
    let objectiveScore = 0;
    let objectiveMaxScore = 0;
    let manualReviewQueued = false;

    for (const q of questions) {
      if (q.type === 'MCQ' || q.type === 'OUTPUT_PREDICTION') {
        objectiveMaxScore += q.points;
        const answer = answers[q.questionId];
        if (
          q.type === 'MCQ' &&
          typeof q.correctOptionIndex === 'number' &&
          answer === q.correctOptionIndex
        ) {
          objectiveScore += q.points;
        } else if (
          q.type === 'OUTPUT_PREDICTION' &&
          typeof q.expectedAnswer === 'string' &&
          (typeof answer === 'string' || typeof answer === 'number') &&
          String(answer).trim() === q.expectedAnswer.trim()
        ) {
          objectiveScore += q.points;
        }
      } else {
        manualReviewQueued = true;
      }
    }

    return { objectiveScore, objectiveMaxScore, manualReviewQueued };
  }

  // --- Integrity Review Queue ---

  async listIntegrityReviews(
    tenantId: string,
    assessmentId: string,
  ): Promise<IntegrityReviewRecord[]> {
    const snap = await this.firestore
      .collection('activityEvents')
      .where('tenantId', '==', tenantId)
      .where('category', '==', 'INTEGRITY_REVIEW_SIGNAL')
      .where('assessmentId', '==', assessmentId)
      .limit(200)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        assessmentId: String(data['assessmentId'] ?? assessmentId),
        attemptId: data['attemptId'] as string | undefined,
        problemId: data['problemId'] as string | undefined,
        tenantId,
        userId: String(data['userId'] ?? ''),
        eventType: String(data['eventType'] ?? ''),
        sizeBucket: String(data['sizeBucket'] ?? ''),
        confidenceLabel: String(data['confidenceLabel'] ?? 'LOW'),
        explanation: String(data['explanation'] ?? ''),
        reviewStatus: String(data['reviewStatus'] ?? 'PENDING_HUMAN_REVIEW'),
        decision: data['decision'] as IntegrityDecisionInput['decision'] | undefined,
        decisionReason: data['decisionReason'] as string | undefined,
        reviewedBy: data['reviewedBy'] as string | undefined,
        reviewedAt: data['reviewedAt'] as string | undefined,
      };
    });
  }

  async logIntegrityDecision(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    assessmentId: string,
    reviewId: string,
    input: IntegrityDecisionInput,
  ): Promise<{ reviewId: string; decision: IntegrityDecisionInput['decision']; reviewedAt: string }> {
    const docRef = this.firestore.collection('activityEvents').doc(reviewId);
    const snap = await docRef.get();
    const data = snap.data();
    if (!snap.exists || data?.['tenantId'] !== tenantId) {
      throw new NotFoundException({
        code: 'INTEGRITY_REVIEW_NOT_FOUND',
        message: `Integrity review "${reviewId}" not found`,
      });
    }
    if (
      data['category'] !== 'INTEGRITY_REVIEW_SIGNAL' ||
      data['assessmentId'] !== assessmentId
    ) {
      throw new ForbiddenException({
        code: 'INTEGRITY_REVIEW_ASSESSMENT_MISMATCH',
        message:
          'Integrity review event does not belong to the requested assessment.',
      });
    }

    const reviewedAt = new Date().toISOString();
    await docRef.set(
      {
        reviewStatus: 'REVIEWED',
        decision: input.decision,
        decisionReason: input.reason,
        reviewedBy: auth.uid,
        reviewedAt,
      },
      { merge: true },
    );

    await this.auditLogService.record({
      tenantId,
      actorId: auth.uid,
      actorRole: role,
      action: 'INTEGRITY_REVIEW_DECISION',
      targetType: 'integrityReview',
      targetId: reviewId,
      changes: {
        assessmentId,
        decision: input.decision,
        reason: input.reason,
      },
    });

    return { reviewId, decision: input.decision, reviewedAt };
  }

  private async requireAssessment(
    tenantId: string,
    assessmentId: string,
  ): Promise<AssessmentRecord> {
    const snap = await this.firestore
      .collection('assessments')
      .doc(assessmentId)
      .get();
    if (!snap.exists || snap.data()?.['tenantId'] !== tenantId) {
      throw new NotFoundException({
        code: 'ASSESSMENT_NOT_FOUND',
        message: `Assessment "${assessmentId}" not found`,
      });
    }
    return {
      ...(snap.data() as AssessmentRecord),
      id: snap.id,
    };
  }

  private async requireOwnedAttempt(
    tenantId: string,
    uid: string,
    attemptId: string,
  ): Promise<AssessmentAttemptRecord> {
    const snap = await this.firestore
      .collection('assessmentAttempts')
      .doc(attemptId)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'ATTEMPT_NOT_FOUND',
        message: `Attempt "${attemptId}" not found`,
      });
    }
    const data = snap.data() as AssessmentAttemptRecord;
    if (data.tenantId !== tenantId || data.uid !== uid) {
      throw new ForbiddenException({
        code: 'ATTEMPT_ACCESS_DENIED',
        message: 'Unauthorized access to assessment attempt',
      });
    }
    return { ...data, id: snap.id };
  }
}
