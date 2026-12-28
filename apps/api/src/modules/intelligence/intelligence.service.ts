import {
  type MentorInterventionRecord,
  Role,
  type SkillNode,
  type SkillRecommendation,
  type Student360Snapshot,
  type UserSkillSnapshot,
} from '@fun-code/contracts';
import type { RecommendationOverrideInput } from '@fun-code/validation';
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { AcademicsService } from '../academics/academics.service';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { GrowthScoreService } from './growth-score.service';
import {
  type RecommendationOverrideRecord,
  RecommendationService,
} from './recommendation.service';
import { SEED_SKILL_GRAPH, SKILL_NODE_MAP } from './skill-graph.data';

@Injectable()
export class IntelligenceService {
  constructor(
    @Inject(FirestoreService) private readonly firestore: FirestoreService,
    @Inject(AcademicsService) private readonly academicsService: AcademicsService,
    @Inject(AuditLogService) private readonly auditLogService: AuditLogService,
    @Inject(GrowthScoreService)
    private readonly growthScoreService: GrowthScoreService,
    @Inject(RecommendationService)
    private readonly recommendationService: RecommendationService,
  ) {}

  async getSkillGraph(): Promise<SkillNode[]> {
    const snap = await this.firestore.collection('skills').get();
    if (snap.docs.length === 0) {
      return [...SEED_SKILL_GRAPH].sort((a, b) => a.order - b.order);
    }

    return snap.docs
      .map((doc) => doc.data() as SkillNode)
      .sort((a, b) => a.order - b.order);
  }

  async seedSkillGraph(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ seededCount: number; skills: SkillNode[] }> {
    const serverTs = this.firestore.serverTimestamp();
    await Promise.all(
      SEED_SKILL_GRAPH.map((node) =>
        this.firestore
          .collection('skills')
          .doc(node.id)
          .set(
            {
              ...node,
              createdAt: serverTs,
              updatedAt: serverTs,
            },
            { merge: true },
          ),
      ),
    );

    await this.auditLogService.record({
      tenantId,
      actorId,
      actorRole,
      action: 'SKILL_GRAPH_SEEDED',
      targetType: 'skillGraph',
      targetId: 'global',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        seededCount: SEED_SKILL_GRAPH.length,
      },
    });

    return {
      seededCount: SEED_SKILL_GRAPH.length,
      skills: [...SEED_SKILL_GRAPH],
    };
  }

  async getStudentRecommendations(
    tenantId: string,
    studentId: string,
    actorId: string,
    actorRole: Role,
    includeDismissed = false,
  ): Promise<SkillRecommendation[]> {
    await this.assertCanReadStudentIntelligence(
      tenantId,
      studentId,
      actorId,
      actorRole,
    );

    const tenantRef = this.firestore.collection('tenants').doc(tenantId);
    const [skillSnaps, studentSnap, studentDoc, membershipDoc, overrides, graphNodes] =
      await Promise.all([
        this.firestore
          .collection('users')
          .doc(studentId)
          .collection('skillSnapshots')
          .get(),
        tenantRef.collection('studentSnapshots').doc(studentId).get(),
        tenantRef.collection('students').doc(studentId).get(),
        tenantRef.collection('memberships').doc(studentId).get(),
        this.recommendationService.listOverridesForStudent(tenantId, studentId),
        this.getSkillGraph(),
      ]);

    if (
      (actorRole === Role.COLLEGE_ADMIN ||
        actorRole === Role.COLLEGE_COORDINATOR) &&
      !studentSnap.exists &&
      !studentDoc.exists &&
      !membershipDoc.exists
    ) {
      throw new NotFoundException({
        code: 'STUDENT_NOT_IN_TENANT',
        message: `Student "${studentId}" does not belong to tenant "${tenantId}"`,
      });
    }

    const snapshots = skillSnaps.docs
      .map((doc) => doc.data() as UserSkillSnapshot)
      .filter((s) => s.tenantId === tenantId);
    const studentData = studentSnap.exists
      ? (studentSnap.data() as Student360Snapshot)
      : undefined;
    const graphMap = new Map(
      graphNodes.length > 0
        ? graphNodes.map((n) => [n.id, n] as const)
        : SKILL_NODE_MAP.entries(),
    );

    return this.recommendationService.generateRecommendations({
      snapshots,
      skillGraphMap: graphMap,
      overrides,
      lastActiveAt: studentData?.lastActiveAt,
      includeDismissed,
    });
  }

  async listStudentInterventions(
    tenantId: string,
    studentId: string,
    actorId: string,
    actorRole: Role,
  ): Promise<MentorInterventionRecord[]> {
    await this.assertCanReadStudentIntelligence(
      tenantId,
      studentId,
      actorId,
      actorRole,
    );

    const tenantRef = this.firestore.collection('tenants').doc(tenantId);
    const [studentSnap, studentDoc, membershipDoc] = await Promise.all([
      tenantRef.collection('studentSnapshots').doc(studentId).get(),
      tenantRef.collection('students').doc(studentId).get(),
      tenantRef.collection('memberships').doc(studentId).get(),
    ]);

    if (
      (actorRole === Role.COLLEGE_ADMIN ||
        actorRole === Role.COLLEGE_COORDINATOR ||
        actorRole === Role.SUPER_ADMIN ||
        actorRole === Role.PLATFORM_ADMIN) &&
      !studentSnap.exists &&
      !studentDoc.exists &&
      !membershipDoc.exists
    ) {
      throw new NotFoundException({
        code: 'STUDENT_NOT_IN_TENANT',
        message: `Student "${studentId}" does not belong to tenant "${tenantId}"`,
      });
    }

    return this.recommendationService.listInterventionsForStudent(
      tenantId,
      studentId,
    );
  }

  async overrideStudentRecommendation(
    tenantId: string,
    studentId: string,
    skillId: string,
    actorId: string,
    actorRole: Role,
    input: RecommendationOverrideInput,
    meta?: { ipAddress?: string; userAgent?: string },
    idempotencyKey?: string,
  ): Promise<RecommendationOverrideRecord> {
    return this.recommendationService.applyMentorOverride(
      tenantId,
      studentId,
      skillId,
      actorId,
      actorRole,
      input,
      meta,
      idempotencyKey,
    );
  }

  getGrowthScoreConfig() {
    return this.growthScoreService.getConfig();
  }

  private async assertCanReadStudentIntelligence(
    tenantId: string,
    studentId: string,
    actorId: string,
    actorRole: Role,
  ): Promise<void> {
    if (actorRole === Role.STUDENT) {
      if (actorId !== studentId) {
        throw new ForbiddenException({
          code: 'STUDENT_SELF_ACCESS_ONLY',
          message: 'Students may only access their own skill recommendations',
        });
      }
      return;
    }

    if (actorRole === Role.MENTOR) {
      await this.academicsService.assertMentorCanAccessStudent(
        tenantId,
        actorId,
        studentId,
      );
      return;
    }

    if (
      actorRole !== Role.COLLEGE_ADMIN &&
      actorRole !== Role.COLLEGE_COORDINATOR &&
      actorRole !== Role.SUPER_ADMIN &&
      actorRole !== Role.PLATFORM_ADMIN
    ) {
      throw new ForbiddenException({
        code: 'INTELLIGENCE_ACCESS_DENIED',
        message: 'Caller is not authorized to read student skill intelligence',
      });
    }
  }
}
