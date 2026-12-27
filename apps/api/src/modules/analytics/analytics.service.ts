import {
  DifficultyLevel,
  MentorAssignmentScope,
  type MentorOverviewResponse,
  type MentorStudentOverviewItem,
  type PlatformAnalyticsOverviewSnapshot,
  Role,
  type SkillRecommendation,
  type Student360Snapshot,
  type StudentHealthState,
  type TenantAnalyticsOverviewSnapshot,
  type UserSkillSnapshot,
} from '@fun-code/contracts';
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import { AcademicsRepository } from '../academics/academics.repository';
import { AcademicsService } from '../academics/academics.service';
import { GrowthScoreService } from '../intelligence/growth-score.service';
import { RecommendationService } from '../intelligence/recommendation.service';
import { AuditLogService } from '../platform-ops/audit-log.service';

export interface Student360Response {
  tenantId: string;
  studentId: string;
  materialized: boolean;
  snapshot: Student360Snapshot;
  skills: UserSkillSnapshot[];
  recommendations: SkillRecommendation[];
}

function hasCsvFormulaPrefix(value: string): boolean {
  for (const ch of value) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (codePoint <= 0x20 || codePoint === 0x7f || /\s/u.test(ch)) {
      continue;
    }
    return ch === '=' || ch === '+' || ch === '-' || ch === '@';
  }
  return false;
}

/**
 * Escapes and sanitizes a CSV cell against formula/DDE injection (OWASP CSV Injection).
 *
 * Strategy:
 * - Finite JavaScript numbers and booleans are formatted directly so legitimate numeric
 *   and boolean analytics columns remain machine-readable.
 * - Any string (or serialized object) whose value starts with `=`, `+`, `-`, or `@` —
 *   including when preceded by Unicode whitespace or ASCII control characters
 *   (`U+0000`–`U+001F`, `U+007F`) — is neutralized by prepending a single quote (`'`)
 *   BEFORE RFC-4180 quoting.
 * - Any cell containing `,`, `"`, `\n`, or `\r` is wrapped in double quotes with internal
 *   double quotes doubled (`""`).
 *
 * Limitations:
 * - Opening the exported `.csv` in Excel, Google Sheets, or LibreOffice Calc treats the
 *   cell as plain text, while plain-text or programmatic CSV parsers will observe the
 *   leading `'` character on neutralized cells.
 * - If downstream consumers require un-prefixed display strings alongside active formula
 *   safety, migrating the export format to typed XLSX (`t="s"`) is required.
 */
export function escapeCsvCell(value: unknown): string {
  const raw =
    value === undefined || value === null
      ? ''
      : typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : JSON.stringify(value);

  const isNumericOrBoolean =
    typeof value === 'number' || typeof value === 'boolean';
  const safeValue =
    !isNumericOrBoolean && hasCsvFormulaPrefix(raw) ? `'${raw}` : raw;

  if (
    safeValue.includes(',') ||
    safeValue.includes('"') ||
    safeValue.includes('\n') ||
    safeValue.includes('\r')
  ) {
    return `"${safeValue.replace(/"/g, '""')}"`;
  }
  return safeValue;
}

@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(FirestoreService) private readonly firestore: FirestoreService,
    @Inject(AcademicsRepository)
    private readonly academicsRepo: AcademicsRepository,
    @Inject(AcademicsService)
    private readonly academicsService: AcademicsService,
    @Inject(GrowthScoreService)
    private readonly growthScoreService: GrowthScoreService,
    @Inject(RecommendationService)
    private readonly recommendationService: RecommendationService,
    @Inject(AuditLogService)
    private readonly auditLogService: AuditLogService,
  ) {}

  /**
   * GET /api/v1/students/:studentId/360
   * Reads ONLY materialized student snapshot, user skillSnapshots, and mentor overrides.
   */
  async getStudent360(
    tenantId: string,
    studentId: string,
    actorId: string,
    actorRole: Role,
  ): Promise<Student360Response> {
    if (actorRole === Role.STUDENT) {
      if (actorId !== studentId) {
        throw new ForbiddenException({
          code: 'STUDENT_SELF_ACCESS_ONLY',
          message: 'Students can only view their own 360 profile',
        });
      }
    } else if (actorRole === Role.MENTOR) {
      await this.academicsService.assertMentorCanAccessStudent(
        tenantId,
        actorId,
        studentId,
      );
    } else if (actorRole !== Role.COLLEGE_ADMIN) {
      throw new ForbiddenException({
        code: 'STUDENT_360_ACCESS_DENIED',
        message: 'Only self, assigned mentor, or scoped College Admin may access student 360',
      });
    }

    const tenantRef = this.firestore.collection('tenants').doc(tenantId);
    const [snapshotDoc, studentDoc, membershipDoc, skillSnaps, overrides] =
      await Promise.all([
        tenantRef.collection('studentSnapshots').doc(studentId).get(),
        tenantRef.collection('students').doc(studentId).get(),
        tenantRef.collection('memberships').doc(studentId).get(),
        this.firestore
          .collection('users')
          .doc(studentId)
          .collection('skillSnapshots')
          .get(),
        this.recommendationService.listOverridesForStudent(tenantId, studentId),
      ]);

    if (
      actorRole === Role.COLLEGE_ADMIN &&
      !snapshotDoc.exists &&
      !studentDoc.exists &&
      !membershipDoc.exists
    ) {
      throw new NotFoundException({
        code: 'STUDENT_NOT_IN_TENANT',
        message: `Student "${studentId}" does not belong to tenant "${tenantId}"`,
      });
    }

    const skills = skillSnaps.docs
      .map((doc) => doc.data() as UserSkillSnapshot)
      .filter((skill) => skill.tenantId === tenantId);

    const snapshot: Student360Snapshot = snapshotDoc.exists
      ? (snapshotDoc.data() as Student360Snapshot)
      : this.buildEmptyStudent360Snapshot(tenantId, studentId, skills);

    const recommendations = this.recommendationService.generateRecommendations({
      snapshots: skills,
      overrides,
      lastActiveAt: snapshot.lastActiveAt,
    });

    return {
      tenantId,
      studentId,
      materialized: snapshotDoc.exists,
      snapshot,
      skills,
      recommendations,
    };
  }

  /**
   * GET /api/v1/analytics/mentor/overview
   * Resolves active mentor assignments and reads ONLY materialized studentSnapshots.
   */
  async getMentorOverview(
    tenantId: string,
    mentorUid: string,
  ): Promise<MentorOverviewResponse> {
    const assignments = await this.academicsRepo.listMentorAssignments(
      tenantId,
      { mentorUid, activeOnly: true },
    );

    const studentSnapshotsCol = this.firestore
      .collection('tenants')
      .doc(tenantId)
      .collection('studentSnapshots');

    const studentById = new Map<string, Student360Snapshot>();

    const studentAssignments = assignments.filter(
      (a) => a.scopeType === MentorAssignmentScope.STUDENT,
    );
    const sectionAssignments = assignments.filter(
      (a) => a.scopeType === MentorAssignmentScope.SECTION,
    );
    const batchAssignments = assignments.filter(
      (a) => a.scopeType === MentorAssignmentScope.BATCH,
    );

    const [studentDocs, sectionQueries, batchQueries] = await Promise.all([
      Promise.all(
        studentAssignments.map((a) => studentSnapshotsCol.doc(a.targetId).get()),
      ),
      Promise.all(
        sectionAssignments.map((a) =>
          studentSnapshotsCol.where('sectionId', '==', a.targetId).get(),
        ),
      ),
      Promise.all(
        batchAssignments.map((a) =>
          studentSnapshotsCol.where('batchId', '==', a.targetId).get(),
        ),
      ),
    ]);

    for (const snap of studentDocs) {
      if (snap.exists) {
        const data = snap.data() as Student360Snapshot;
        studentById.set(data.userId || snap.id, data);
      }
    }
    for (const qSnap of [...sectionQueries, ...batchQueries]) {
      for (const doc of qSnap.docs) {
        const data = doc.data() as Student360Snapshot;
        studentById.set(data.userId || doc.id, data);
      }
    }

    const summaryCounts: Record<StudentHealthState, number> = {
      HEALTHY: 0,
      ATTENTION: 0,
      CRITICAL: 0,
    };

    const students: MentorStudentOverviewItem[] = Array.from(
      studentById.values(),
    )
      .map((rawSnap) => {
        const s = rawSnap as Partial<Student360Snapshot>;
        const state: StudentHealthState = s.healthState ?? 'ATTENTION';
        summaryCounts[state] += 1;
        return {
          studentId: s.userId ?? s.id ?? '',
          ...(s.displayName ? { displayName: s.displayName } : {}),
          ...(s.departmentId ? { departmentId: s.departmentId } : {}),
          ...(s.batchId ? { batchId: s.batchId } : {}),
          ...(s.sectionId ? { sectionId: s.sectionId } : {}),
          growthScore: s.growthScore ?? 0,
          confidence: s.confidence ?? 'LOW',
          evidenceCount: s.evidenceCount ?? 0,
          healthState: state,
          reasons:
            Array.isArray(s.healthReasons) && s.healthReasons.length > 0
              ? s.healthReasons
              : ['No materialized evidence reasons available yet'],
          ...(s.skillMasteryMap ? { skillMasteryMap: s.skillMasteryMap } : {}),
          ...(s.lastActiveAt ? { lastActiveAt: s.lastActiveAt } : {}),
        };
      })
      .sort((a, b) => {
        const rank: Record<StudentHealthState, number> = {
          CRITICAL: 0,
          ATTENTION: 1,
          HEALTHY: 2,
        };
        return rank[a.healthState] - rank[b.healthState];
      });

    return {
      tenantId,
      mentorUid,
      totalAssignedStudents: students.length,
      summaryCounts,
      students,
    };
  }

  /**
   * GET /api/v1/analytics/tenants/:tenantId/overview
   * Reads ONLY the single materialized `tenants/{tenantId}/analyticsSnapshots/overview` doc.
   */
  async getTenantOverview(
    tenantId: string,
  ): Promise<TenantAnalyticsOverviewSnapshot> {
    const overviewSnap = await this.firestore
      .collection('tenants')
      .doc(tenantId)
      .collection('analyticsSnapshots')
      .doc('overview')
      .get();

    if (!overviewSnap.exists) {
      return this.buildEmptyTenantOverview(tenantId);
    }

    const raw = overviewSnap.data() as TenantAnalyticsOverviewSnapshot & {
      _sums?: unknown;
      _activeStudentLastSeenAt?: unknown;
      updatedAtServer?: unknown;
    };
    const {
      _sums: _ignoredSums,
      _activeStudentLastSeenAt: _ignoredActiveMap,
      updatedAtServer: _ignoredTs,
      ...clean
    } = raw;
    return clean;
  }

  /**
   * GET /api/v1/analytics/platform/overview
   * Reads ONLY the single materialized `platformAnalytics/overview` doc.
   */
  async getPlatformOverview(): Promise<PlatformAnalyticsOverviewSnapshot> {
    const snap = await this.firestore
      .collection('platformAnalytics')
      .doc('overview')
      .get();

    if (!snap.exists) {
      return {
        id: 'overview',
        globalKpis: {
          totalTenants: 0,
          activeTenants: 0,
          totalStudents: 0,
          activeStudents: 0,
          totalSubmissionsProcessed: 0,
          avgGrowthScore: 0,
          avgPassRate: 0,
        },
        topColleges: [],
        tenantSummaries: {},
        systemHealth: {
          status: 'HEALTHY',
          analyticsPipelineStatus: 'IDLE',
          totalEventsProcessed: 0,
        },
        updatedAt: new Date().toISOString(),
      };
    }

    const raw = snap.data() as PlatformAnalyticsOverviewSnapshot & {
      updatedAtServer?: unknown;
    };
    const { updatedAtServer: _ignored, ...clean } = raw;
    return clean;
  }

  /**
   * GET /api/v1/analytics/tenants/:tenantId/export?format=csv
   * Reads ONLY materialized tenant overview & studentSnapshots, and emits an AuditLog entry.
   */
  async exportTenantAnalyticsCsv(
    tenantId: string,
    actorId: string,
    actorRole: Role,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<string> {
    const [overview, studentSnaps] = await Promise.all([
      this.getTenantOverview(tenantId),
      this.firestore
        .collection('tenants')
        .doc(tenantId)
        .collection('studentSnapshots')
        .get(),
    ]);

    const lines: string[] = [
      'recordType,tenantId,id,label,departmentId,batchId,growthScore,confidence,healthState,cpiScore,avgMastery,updatedAt',
      [
        'TENANT_SUMMARY',
        escapeCsvCell(tenantId),
        'overview',
        escapeCsvCell(overview.tenantName ?? tenantId),
        '',
        '',
        '',
        '',
        '',
        escapeCsvCell(overview.collegePerformanceIndex.normalizedScore),
        '',
        escapeCsvCell(overview.updatedAt),
      ].join(','),
    ];

    for (const skill of overview.weakSkills) {
      lines.push(
        [
          'WEAK_SKILL',
          escapeCsvCell(tenantId),
          escapeCsvCell(skill.skillId),
          escapeCsvCell(skill.skillId),
          '',
          '',
          '',
          '',
          '',
          '',
          escapeCsvCell(skill.avgMastery),
          escapeCsvCell(overview.updatedAt),
        ].join(','),
      );
    }

    for (const doc of studentSnaps.docs) {
      const s = doc.data() as Student360Snapshot;
      lines.push(
        [
          'STUDENT_SNAPSHOT',
          escapeCsvCell(tenantId),
          escapeCsvCell(s.userId || doc.id),
          escapeCsvCell(s.displayName ?? ''),
          escapeCsvCell(s.departmentId ?? ''),
          escapeCsvCell(s.batchId ?? ''),
          escapeCsvCell(s.growthScore),
          escapeCsvCell(s.confidence),
          escapeCsvCell(s.healthState),
          '',
          '',
          escapeCsvCell(s.updatedAt),
        ].join(','),
      );
    }

    await this.auditLogService.record({
      tenantId,
      actorId,
      actorRole,
      action: 'TENANT_ANALYTICS_EXPORTED',
      targetType: 'analyticsSnapshot',
      targetId: 'overview',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        format: 'csv',
        studentSnapshotCount: studentSnaps.docs.length,
        totalStudents: overview.totalStudents,
        cpiScore: overview.collegePerformanceIndex.normalizedScore,
      },
    });

    return lines.join('\n');
  }

  /**
   * GET /api/v1/analytics/platform/export?format=csv
   * Reads ONLY materialized `platformAnalytics/overview` doc, neutralizes CSV cells, and emits an AuditLog entry.
   */
  async exportPlatformAnalyticsCsv(
    actorId: string,
    actorRole: Role,
    meta?: { ipAddress?: string; userAgent?: string },
  ): Promise<string> {
    if (
      actorRole !== Role.SUPER_ADMIN &&
      actorRole !== Role.PLATFORM_ADMIN
    ) {
      throw new ForbiddenException({
        code: 'PLATFORM_EXPORT_FORBIDDEN',
        message: 'Only verified Super or Platform Admins can export global platform analytics',
      });
    }

    const overview = await this.getPlatformOverview();
    const lines: string[] = [
      'recordType,scope,tenantId,tenantName,totalTenants,activeTenants,totalStudents,activeStudents,totalSubmissions,avgGrowthScore,avgPassRate,cpiScore,systemStatus,updatedAt',
      [
        'PLATFORM_SUMMARY',
        'platform',
        'global',
        'All Colleges (Platform)',
        escapeCsvCell(overview.globalKpis.totalTenants),
        escapeCsvCell(overview.globalKpis.activeTenants),
        escapeCsvCell(overview.globalKpis.totalStudents),
        escapeCsvCell(overview.globalKpis.activeStudents),
        escapeCsvCell(overview.globalKpis.totalSubmissionsProcessed),
        escapeCsvCell(overview.globalKpis.avgGrowthScore),
        escapeCsvCell(overview.globalKpis.avgPassRate),
        '',
        escapeCsvCell(overview.systemHealth.status),
        escapeCsvCell(overview.updatedAt),
      ].join(','),
    ];

    const colleges =
      overview.topColleges.length > 0
        ? overview.topColleges
        : Object.values(overview.tenantSummaries);

    for (const college of colleges) {
      lines.push(
        [
          'COLLEGE_RANKING',
          'tenant',
          escapeCsvCell(college.tenantId),
          escapeCsvCell(college.tenantName),
          '',
          '',
          escapeCsvCell(college.totalStudents),
          escapeCsvCell(college.activeStudents),
          '',
          escapeCsvCell(college.avgGrowthScore),
          escapeCsvCell(college.passRate),
          escapeCsvCell(college.cpiScore ?? ''),
          '',
          escapeCsvCell(overview.updatedAt),
        ].join(','),
      );
    }

    await this.auditLogService.record({
      tenantId: 'global',
      actorId,
      actorRole,
      action: 'PLATFORM_ANALYTICS_EXPORTED',
      targetType: 'platformAnalytics',
      targetId: 'overview',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        format: 'csv',
        totalTenants: overview.globalKpis.totalTenants,
        collegeRowsExported: colleges.length,
      },
    });

    return lines.join('\n');
  }

  private buildEmptyStudent360Snapshot(
    tenantId: string,
    studentId: string,
    skills: readonly UserSkillSnapshot[],
  ): Student360Snapshot {
    const breakdown = this.growthScoreService.evaluateFromSkillSnapshots({
      snapshots: skills,
    });
    const skillMasteryMap: Record<string, number> = {};
    for (const s of skills) {
      skillMasteryMap[s.skillId] = s.masteryScore;
    }

    return {
      id: studentId,
      tenantId,
      userId: studentId,
      growthScore: breakdown.overallScore,
      growthBreakdown: breakdown,
      confidence: breakdown.confidence,
      evidenceCount: breakdown.evidenceCount,
      healthState: 'ATTENTION',
      healthReasons: ['Low practice evidence; diagnostic calibration recommended'],
      skillMasteryMap,
      solvedByDifficulty: {
        [DifficultyLevel.EASY]: 0,
        [DifficultyLevel.MEDIUM]: 0,
        [DifficultyLevel.HARD]: 0,
      },
      totalSubmissions: 0,
      acceptedSubmissions: 0,
      streakDays: 0,
      contestScore: 0,
      assessmentScore: 0,
      courseCompletionRate: 0,
      recentVerdicts: {},
      updatedAt: new Date().toISOString(),
    };
  }

  private buildEmptyTenantOverview(
    tenantId: string,
  ): TenantAnalyticsOverviewSnapshot {
    return {
      id: 'overview',
      tenantId,
      totalStudents: 0,
      activeStudents: 0,
      totalSubmissionsProcessed: 0,
      acceptedSubmissionsProcessed: 0,
      departmentHeatmaps: {},
      batchHeatmaps: {},
      skillSummaryMap: {},
      skillGapHeatmap: [],
      weakSkills: [],
      assignmentCompletion: {
        completedCount: 0,
        totalAssignedCount: 0,
        completionRate: 0,
      },
      collegePerformanceIndex: {
        version: '1.0.0',
        normalizedScore: null,
        eligible: false,
        minimumSampleSize: 5,
        actualSampleSize: 0,
        reason: 'Insufficient cohort sample size (0 < 5)',
        components: {
          avgSkill: 0,
          growth: 0,
          courseCompletion: 0,
          contest: 0,
          assessment: 0,
          participation: 0,
          consistency: 0,
        },
        weights: {
          avgSkill: 0.3,
          growth: 0.2,
          courseCompletion: 0.15,
          contest: 0.1,
          assessment: 0.1,
          participation: 0.1,
          consistency: 0.05,
        },
      },
      updatedAt: new Date().toISOString(),
    };
  }
}
