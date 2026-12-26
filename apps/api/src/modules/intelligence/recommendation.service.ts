import {
  DifficultyLevel,
  MentorAssignmentScope,
  Role,
  type SkillNode,
  type SkillRecommendation,
  type UserSkillSnapshot,
} from '@fun-code/contracts';
import type { RecommendationOverrideInput } from '@fun-code/validation';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { AcademicsRepository } from '../academics/academics.repository';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { SKILL_NODE_MAP } from './skill-graph.data';

export interface RecommendationOverrideRecord {
  id: string;
  tenantId: string;
  studentId: string;
  skillId: string;
  action: 'PIN' | 'OVERRIDE' | 'DISMISS';
  reason: string;
  targetSkillId?: string;
  customTitle?: string;
  overriddenBy: string;
  overriddenAt: string;
}

const DEFAULT_INACTIVITY_DAYS_THRESHOLD = 14;
const LOW_EVIDENCE_MAX = 2;

@Injectable()
export class RecommendationService {
  constructor(
    @Inject(FirestoreService) private readonly firestore: FirestoreService,
    @Inject(AcademicsRepository)
    private readonly academicsRepo: AcademicsRepository,
    @Inject(AuditLogService)
    private readonly auditLogService: AuditLogService,
  ) {}

  generateRecommendations(params: {
    snapshots: readonly UserSkillSnapshot[];
    skillGraphMap?: ReadonlyMap<string, SkillNode>;
    overrides?: readonly RecommendationOverrideRecord[];
    lastActiveAt?: string;
    now?: Date;
    includeDismissed?: boolean;
  }): SkillRecommendation[] {
    const graphMap = params.skillGraphMap ?? SKILL_NODE_MAP;
    const now = params.now ?? new Date();
    const overrideBySkill = new Map<string, RecommendationOverrideRecord>();
    for (const ov of params.overrides ?? []) {
      overrideBySkill.set(ov.skillId, ov);
    }

    const snapshotBySkill = new Map<string, UserSkillSnapshot>();
    for (const snap of params.snapshots) {
      snapshotBySkill.set(snap.skillId, snap);
    }

    const recommendations: SkillRecommendation[] = [];

    // Rule 2: Long inactivity -> short re-entry task
    if (params.lastActiveAt) {
      const lastActiveMs = Date.parse(params.lastActiveAt);
      if (!Number.isNaN(lastActiveMs)) {
        const inactiveDays = Math.floor(
          (now.getTime() - lastActiveMs) / (24 * 60 * 60 * 1000),
        );
        if (inactiveDays >= DEFAULT_INACTIVITY_DAYS_THRESHOLD) {
          const fallbackSkillId =
            params.snapshots[0]?.skillId ?? 'arrays-hashing';
          const node = graphMap.get(fallbackSkillId);
          recommendations.push(
            this.applyOverrideToItem(
              {
                id: `rec-reentry-${fallbackSkillId}`,
                skillId: fallbackSkillId,
                skillName: node?.name ?? fallbackSkillId,
                ruleType: 'INACTIVITY_REENTRY',
                priority: 95,
                title: `10-minute warm-up in ${node?.name ?? fallbackSkillId}`,
                reason: `Inactive for ${inactiveDays} days; short re-entry problem recommended to rebuild momentum.`,
                suggestedDifficulty: DifficultyLevel.EASY,
                recommendedSkillId: fallbackSkillId,
                actionLabel: 'Start 10-min Warm-up',
                status: 'ACTIVE',
              },
              overrideBySkill.get(fallbackSkillId),
            ),
          );
        }
      }
    }

    // Evaluate per-skill rules: low evidence, repeated failure, consistent success
    for (const snap of params.snapshots) {
      const node = graphMap.get(snap.skillId);
      const skillName = node?.name ?? snap.skillId;

      if (snap.evidenceCount <= LOW_EVIDENCE_MAX || snap.confidence === 'LOW') {
        recommendations.push(
          this.applyOverrideToItem(
            {
              id: `rec-diag-${snap.skillId}`,
              skillId: snap.skillId,
              skillName,
              ruleType: 'DIAGNOSTIC_LOW_EVIDENCE',
              priority: 75,
              title: `Diagnostic check for ${skillName}`,
              reason: `Low evidence (${snap.evidenceCount} attempt(s)): complete a quick diagnostic task rather than treating this as a low-score failure.`,
              suggestedDifficulty: DifficultyLevel.EASY,
              recommendedSkillId: snap.skillId,
              actionLabel: 'Take Diagnostic Task',
              status: 'ACTIVE',
            },
            overrideBySkill.get(snap.skillId),
          ),
        );
        continue;
      }

      const passRate =
        snap.attemptCount > 0 ? snap.solvedCount / snap.attemptCount : 1;
      if (snap.recentFailureCount >= 3 || (snap.attemptCount >= 3 && passRate < 0.4)) {
        const prereqId = this.pickWeakestPrerequisite(node, snapshotBySkill);
        const prereqNode = graphMap.get(prereqId);
        recommendations.push(
          this.applyOverrideToItem(
            {
              id: `rec-prereq-${snap.skillId}`,
              skillId: snap.skillId,
              skillName,
              ruleType: 'PREREQUISITE_REINFORCEMENT',
              priority: 90,
              title: `Reinforce prerequisite: ${prereqNode?.name ?? prereqId}`,
              reason: `Repeated failures (${snap.recentFailureCount} recent failed attempt(s), pass rate ${Math.round(passRate * 100)}%) in ${skillName}; strengthen ${prereqNode?.name ?? prereqId} first.`,
              suggestedDifficulty: DifficultyLevel.EASY,
              recommendedSkillId: prereqId,
              actionLabel: 'Practice Prerequisite',
              status: 'ACTIVE',
            },
            overrideBySkill.get(snap.skillId),
          ),
        );
        continue;
      }

      if (
        snap.consecutiveSuccessCount >= 3 ||
        (snap.masteryScore >= 45 && passRate >= 0.75 && snap.distinctHardSolved === 0)
      ) {
        const nextDifficulty =
          snap.distinctMediumSolved === 0
            ? DifficultyLevel.MEDIUM
            : DifficultyLevel.HARD;
        recommendations.push(
          this.applyOverrideToItem(
            {
              id: `rec-stepup-${snap.skillId}`,
              skillId: snap.skillId,
              skillName,
              ruleType: 'DIFFICULTY_STEP_UP',
              priority: 80,
              title: `Step up to ${nextDifficulty} in ${skillName}`,
              reason: `Consistent success (${snap.consecutiveSuccessCount} consecutive passes, mastery ${snap.masteryScore}); ready for ${nextDifficulty} challenges.`,
              suggestedDifficulty: nextDifficulty,
              recommendedSkillId: snap.skillId,
              actionLabel: `Attempt ${nextDifficulty}`,
              status: 'ACTIVE',
            },
            overrideBySkill.get(snap.skillId),
          ),
        );
      }
    }

    // If student has no snapshots yet, emit diagnostic starter recommendation
    if (recommendations.length === 0) {
      const starterId = 'arrays-hashing';
      const starterNode = graphMap.get(starterId);
      recommendations.push(
        this.applyOverrideToItem(
          {
            id: `rec-diag-${starterId}`,
            skillId: starterId,
            skillName: starterNode?.name ?? starterId,
            ruleType: 'DIAGNOSTIC_LOW_EVIDENCE',
            priority: 70,
            title: `Start diagnostic calibration in ${starterNode?.name ?? starterId}`,
            reason: 'No practice evidence recorded yet; complete a short diagnostic problem to establish your baseline.',
            suggestedDifficulty: DifficultyLevel.EASY,
            recommendedSkillId: starterId,
            actionLabel: 'Start Diagnostic',
            status: 'ACTIVE',
          },
          overrideBySkill.get(starterId),
        ),
      );
    }

    const filtered = params.includeDismissed
      ? recommendations
      : recommendations.filter((item) => item.status !== 'DISMISSED');

    return filtered.sort((a, b) => b.priority - a.priority);
  }

  async listOverridesForStudent(
    tenantId: string,
    studentId: string,
  ): Promise<RecommendationOverrideRecord[]> {
    const snap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .collection('recommendationOverrides')
      .where('studentId', '==', studentId)
      .get();

    return snap.docs.map((doc) => doc.data() as RecommendationOverrideRecord);
  }

  async applyMentorOverride(
    tenantId: string,
    studentId: string,
    skillId: string,
    actorId: string,
    actorRole: Role,
    input: RecommendationOverrideInput,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<RecommendationOverrideRecord> {
    if (actorRole === Role.MENTOR) {
      const assignments = await this.academicsRepo.listMentorAssignments(
        tenantId,
        { mentorUid: actorId, activeOnly: true },
      );
      const student = await this.academicsRepo.findStudentRecord(
        tenantId,
        studentId,
      );
      const hasAccess =
        Boolean(student) &&
        assignments.some((a) => {
          if (a.scopeType === MentorAssignmentScope.STUDENT) {
            return a.targetId === studentId;
          }
          if (a.scopeType === MentorAssignmentScope.SECTION) {
            return Boolean(student?.sectionId && a.targetId === student.sectionId);
          }
          return Boolean(student?.batchId && a.targetId === student.batchId);
        });
      if (!hasAccess) {
        throw new ForbiddenException({
          code: 'MENTOR_STUDENT_ACCESS_DENIED',
          message: 'Mentor is not actively assigned to this student',
        });
      }
    }

    const docId = `${studentId}_${skillId}`;
    const ref = this.firestore
      .collection('tenants')
      .doc(tenantId)
      .collection('recommendationOverrides')
      .doc(docId);

    const nowIso = new Date().toISOString();
    const serverTs = this.firestore.serverTimestamp();
    const record: RecommendationOverrideRecord = {
      id: docId,
      tenantId,
      studentId,
      skillId,
      action: input.action,
      reason: input.reason,
      ...(input.targetSkillId ? { targetSkillId: input.targetSkillId } : {}),
      ...(input.customTitle ? { customTitle: input.customTitle } : {}),
      overriddenBy: actorId,
      overriddenAt: nowIso,
    };

    await ref.set(
      {
        ...record,
        createdAt: serverTs,
        updatedAt: serverTs,
      },
      { merge: true },
    );

    const auditAction =
      input.action === 'PIN'
        ? 'RECOMMENDATION_PINNED'
        : input.action === 'OVERRIDE'
          ? 'RECOMMENDATION_OVERRIDDEN'
          : 'RECOMMENDATION_DISMISSED';

    await this.auditLogService.record({
      tenantId,
      actorId,
      actorRole,
      action: auditAction,
      targetType: 'recommendation',
      targetId: docId,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        studentId,
        skillId,
        action: input.action,
        reason: input.reason,
        ...(input.targetSkillId ? { targetSkillId: input.targetSkillId } : {}),
      },
    });

    return record;
  }

  private pickWeakestPrerequisite(
    node: SkillNode | undefined,
    snapshotBySkill: ReadonlyMap<string, UserSkillSnapshot>,
  ): string {
    if (!node || node.prerequisiteIds.length === 0) {
      return node?.parentId ?? node?.id ?? 'programming';
    }

    let weakestId = node.prerequisiteIds[0] as string;
    let lowestMastery = snapshotBySkill.get(weakestId)?.masteryScore ?? 0;

    for (const pid of node.prerequisiteIds.slice(1)) {
      const m = snapshotBySkill.get(pid)?.masteryScore ?? 0;
      if (m < lowestMastery) {
        lowestMastery = m;
        weakestId = pid;
      }
    }

    return weakestId;
  }

  private applyOverrideToItem(
    base: SkillRecommendation,
    override?: RecommendationOverrideRecord,
  ): SkillRecommendation {
    if (!override) {
      return base;
    }

    if (override.action === 'PIN') {
      return {
        ...base,
        status: 'PINNED',
        priority: base.priority + 100,
        overrideReason: override.reason,
        overriddenBy: override.overriddenBy,
        overriddenAt: override.overriddenAt,
      };
    }

    if (override.action === 'DISMISS') {
      return {
        ...base,
        status: 'DISMISSED',
        overrideReason: override.reason,
        overriddenBy: override.overriddenBy,
        overriddenAt: override.overriddenAt,
      };
    }

    return {
      ...base,
      status: 'OVERRIDDEN',
      priority: base.priority + 50,
      recommendedSkillId: override.targetSkillId ?? base.recommendedSkillId,
      title: override.customTitle ?? base.title,
      reason: override.reason,
      overrideReason: override.reason,
      overriddenBy: override.overriddenBy,
      overriddenAt: override.overriddenAt,
    };
  }
}
