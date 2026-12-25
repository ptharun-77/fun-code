import {
  type CursorPaginationResult,
  ProblemStatus,
  ProblemVisibility,
  Role,
  type Submission,
  SubmissionStatus,
  Verdict,
} from '@fun-code/contracts';
import type {
  CreateSubmissionInput,
  CursorPaginationQueryInput,
  UpdateSubmissionStatusInput,
} from '@fun-code/validation';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../../common/firestore/firestore.service';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { UsageMeteringService } from '../platform-ops/usage-metering.service';
import { RuntimeRegistryService } from '../runtime-registry/runtime-registry.service';
import { TenantQuotaService } from '../tenants/tenant-quota.service';
import { SubmissionQueueService } from './submission-queue.service';
import { SubmissionsRepository } from './submissions.repository';

export interface CreateSubmissionResult {
  submission: Submission;
  jobId: string;
}

const STAFF_SUBMISSION_ROLES: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.PLATFORM_ADMIN,
  Role.COLLEGE_ADMIN,
  Role.COLLEGE_COORDINATOR,
  Role.MENTOR,
  Role.CONTEST_MANAGER,
]);

@Injectable()
export class SubmissionsService {
  constructor(
    private readonly submissionsRepository: SubmissionsRepository,
    private readonly runtimeRegistryService: RuntimeRegistryService,
    private readonly submissionQueueService: SubmissionQueueService,
    private readonly tenantQuotaService: TenantQuotaService,
    private readonly usageMeteringService: UsageMeteringService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly firestore: FirestoreService,
  ) {}

  async createSubmission(
    tenantId: string,
    auth: VerifiedAuthContext,
    input: CreateSubmissionInput,
    meta?: { requestId?: string },
  ): Promise<CreateSubmissionResult> {
    await this.tenantQuotaService.assertWithinQuota(tenantId, 'submissions', 1);

    const runtime = await this.runtimeRegistryService.getEnabledRuntimeOrThrow(
      input.languageId,
    );

    const limits = await this.assertValidProblemAndVersion(
      tenantId,
      input.problemId,
      input.problemVersionId,
      runtime.languageId,
    );

    const timeLimitMs = Math.min(limits.timeLimitMs, runtime.timeoutMs);
    const memoryLimitMb = Math.min(limits.memoryLimitMb, runtime.memoryMb);
    const queuedAt = new Date().toISOString();

    const submission = await this.submissionsRepository.create(tenantId, {
      userId: auth.uid,
      problemId: input.problemId,
      problemVersionId: input.problemVersionId,
      languageId: runtime.languageId,
      sourceCode: input.sourceCode,
      status: SubmissionStatus.QUEUED,
      score: 0,
      passedTestCount: 0,
      totalTestCount: 0,
      contestId: input.contestId,
      assignmentId: input.assignmentId,
      assessmentId: input.assessmentId,
      queuedAt,
    });

    await this.usageMeteringService.recordUsage({
      tenantId,
      actorId: auth.uid,
      usageType: 'submissions',
      quantity: 1,
      unit: 'submissions',
      idempotencyKey: `submission-${submission.id}`,
      metadata: {
        problemId: input.problemId,
        languageId: runtime.languageId,
      },
    });

    try {
      const { jobId } = await this.submissionQueueService.enqueueSubmission({
        submissionId: submission.id,
        tenantId,
        userId: auth.uid,
        problemId: input.problemId,
        problemVersionId: input.problemVersionId,
        languageId: runtime.languageId,
        sourceCode: input.sourceCode,
        timeLimitMs,
        memoryLimitMb,
        runtime: {
          dockerImage: runtime.dockerImage,
          compileCmd: runtime.compileCmd,
          runCmd: runtime.runCmd,
          cpuLimit: runtime.cpuLimit,
          memoryMb: runtime.memoryMb,
          timeoutMs: runtime.timeoutMs,
        },
        correlationId: meta?.requestId ?? submission.id,
      });

      this.realtimeGateway.emitSubmissionUpdate({
        submissionId: submission.id,
        tenantId,
        userId: auth.uid,
        status: SubmissionStatus.QUEUED,
        updatedAt: queuedAt,
      });

      return { submission, jobId };
    } catch (error: unknown) {
      const completedAt = new Date().toISOString();
      await this.submissionsRepository.update(tenantId, submission.id, {
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.SYSTEM_ERROR,
        errorMessage: 'Submission queue unavailable',
        completedAt,
      });

      this.realtimeGateway.emitSubmissionUpdate({
        submissionId: submission.id,
        tenantId,
        userId: auth.uid,
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.SYSTEM_ERROR,
        errorMessage: 'Submission queue unavailable',
        updatedAt: completedAt,
      });

      throw error;
    }
  }

  async getSubmission(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    submissionId: string,
  ): Promise<Submission> {
    const submission = await this.submissionsRepository.findByIdOrThrow(
      tenantId,
      submissionId,
    );

    if (!STAFF_SUBMISSION_ROLES.has(role) && submission.userId !== auth.uid) {
      throw new ForbiddenException({
        code: 'SUBMISSION_ACCESS_DENIED',
        message: 'Caller is not authorized to view this submission',
      });
    }

    return submission;
  }

  async listSubmissions(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    query: CursorPaginationQueryInput,
  ): Promise<CursorPaginationResult<Submission>> {
    if (STAFF_SUBMISSION_ROLES.has(role)) {
      return this.submissionsRepository.list(tenantId, {
        cursor: query.cursor,
        limit: query.limit,
      });
    }

    return this.submissionsRepository.listForUser(tenantId, auth.uid, {
      cursor: query.cursor,
      limit: query.limit,
    });
  }

  async retrySubmission(
    tenantId: string,
    auth: VerifiedAuthContext,
    role: Role,
    submissionId: string,
    meta?: { requestId?: string; ipAddress?: string; userAgent?: string },
  ): Promise<CreateSubmissionResult> {
    const submission = await this.getSubmission(
      tenantId,
      auth,
      role,
      submissionId,
    );

    const jobStatus = await this.submissionQueueService.getJobStatus(
      tenantId,
      submission.id,
    );
    const isRetryable =
      submission.verdict === Verdict.SYSTEM_ERROR ||
      jobStatus?.state === 'failed';

    if (!isRetryable) {
      throw new BadRequestException({
        code: 'SUBMISSION_NOT_RETRYABLE',
        message:
          'Only failed or system-error submissions can be retried',
      });
    }

    await this.tenantQuotaService.assertWithinQuota(tenantId, 'submissions', 1);
    const runtime = await this.runtimeRegistryService.getEnabledRuntimeOrThrow(
      submission.languageId,
    );
    const limits = await this.assertValidProblemAndVersion(
      tenantId,
      submission.problemId,
      submission.problemVersionId,
      runtime.languageId,
    );

    const updated = await this.submissionsRepository.update(
      tenantId,
      submission.id,
      {
        status: SubmissionStatus.QUEUED,
        score: 0,
        passedTestCount: 0,
      },
    );

    const { jobId } = await this.submissionQueueService.retrySubmissionJob({
      submissionId: updated.id,
      tenantId,
      userId: updated.userId,
      problemId: updated.problemId,
      problemVersionId: updated.problemVersionId,
      languageId: runtime.languageId,
      sourceCode: updated.sourceCode,
      timeLimitMs: Math.min(limits.timeLimitMs, runtime.timeoutMs),
      memoryLimitMb: Math.min(limits.memoryLimitMb, runtime.memoryMb),
      runtime: {
        dockerImage: runtime.dockerImage,
        compileCmd: runtime.compileCmd,
        runCmd: runtime.runCmd,
        cpuLimit: runtime.cpuLimit,
        memoryMb: runtime.memoryMb,
        timeoutMs: runtime.timeoutMs,
      },
      correlationId: meta?.requestId ?? updated.id,
    });

    await this.auditLogService.record({
      tenantId,
      actorId: auth.uid,
      actorRole: role,
      action: 'SUBMISSION_RETRIED',
      targetType: 'submission',
      targetId: updated.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        previousVerdict: submission.verdict,
        jobId,
      },
    });

    this.realtimeGateway.emitSubmissionUpdate({
      submissionId: updated.id,
      tenantId,
      userId: updated.userId,
      status: SubmissionStatus.QUEUED,
      updatedAt: new Date().toISOString(),
    });

    return { submission: updated, jobId };
  }

  async applyStatusUpdate(
    tenantId: string,
    submissionId: string,
    patch: UpdateSubmissionStatusInput,
  ): Promise<Submission> {
    const updated = await this.submissionsRepository.update(
      tenantId,
      submissionId,
      patch,
    );

    this.realtimeGateway.emitSubmissionUpdate({
      submissionId: updated.id,
      tenantId,
      userId: updated.userId,
      status: updated.status,
      verdict: updated.verdict,
      executionTimeMs: updated.executionTimeMs,
      memoryUsedKb: updated.memoryUsedKb,
      errorMessage: updated.errorMessage,
      updatedAt: new Date().toISOString(),
    });

    return updated;
  }

  private async assertValidProblemAndVersion(
    tenantId: string,
    problemId: string,
    problemVersionId: string,
    languageId: string,
  ): Promise<{ timeLimitMs: number; memoryLimitMb: number }> {
    const problemRef = this.firestore.collection('problems').doc(problemId);
    const problemSnap = await problemRef.get();
    let versionSnap =
      typeof (problemRef as { collection?: unknown }).collection === 'function'
        ? await problemRef.collection('versions').doc(problemVersionId).get()
        : null;
    if (!versionSnap || !versionSnap.exists) {
      versionSnap = await this.firestore
        .collection('problemVersions')
        .doc(problemVersionId)
        .get();
    }

    if (!problemSnap.exists) {
      throw new NotFoundException({
        code: 'PROBLEM_NOT_FOUND',
        message: `Problem "${problemId}" does not exist`,
      });
    }

    const problemData = problemSnap.data() ?? {};
    const isTenantProblem = problemData['tenantId'] === tenantId;
    const isPublicPublished =
      problemData['isPublic'] === true &&
      problemData['status'] === ProblemStatus.PUBLISHED &&
      problemData['visibility'] === ProblemVisibility.PUBLIC;

    if (!isTenantProblem && !isPublicPublished) {
      throw new ForbiddenException({
        code: 'PROBLEM_ACCESS_DENIED',
        message: 'Problem is not accessible in this tenant',
      });
    }

    if (!versionSnap.exists) {
      throw new NotFoundException({
        code: 'PROBLEM_VERSION_NOT_FOUND',
        message: `Problem version "${problemVersionId}" does not exist`,
      });
    }

    const versionData = versionSnap.data() ?? {};
    if (versionData['problemId'] !== problemId) {
      throw new BadRequestException({
        code: 'PROBLEM_VERSION_MISMATCH',
        message: 'Problem version does not belong to the specified problem',
      });
    }

    const supportedRaw: unknown = versionData['supportedLanguages'];
    if (
      Array.isArray(supportedRaw) &&
      supportedRaw.length > 0 &&
      !supportedRaw.includes(languageId)
    ) {
      throw new BadRequestException({
        code: 'LANGUAGE_NOT_SUPPORTED_FOR_PROBLEM',
        message: `Language "${languageId}" is not enabled for this problem`,
      });
    }

    const timeLimitMs = Number(versionData['timeLimitMs'] ?? 2000);
    const memoryLimitMb = Number(versionData['memoryLimitMb'] ?? 256);

    return {
      timeLimitMs:
        Number.isFinite(timeLimitMs) && timeLimitMs > 0 ? timeLimitMs : 2000,
      memoryLimitMb:
        Number.isFinite(memoryLimitMb) && memoryLimitMb > 0
          ? memoryLimitMb
          : 256,
    };
  }
}
