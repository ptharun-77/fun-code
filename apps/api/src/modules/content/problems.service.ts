import {
  CheckerType,
  type CursorPaginationResult,
  ProblemCompletionStatus,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVisibility,
  type Problem,
  type ProblemVersion,
  type PublicProblemDetail,
  type PublicProblemSummary,
  type PublicProblemVersion,
  Role,
  type TestSuite,
} from '@fun-code/contracts';
import type {
  CreateCmsProblemInput,
  ListProblemsQueryInput,
  ReviewProblemInput,
  UpdateCmsProblemInput,
  UpsertTestSuiteInput,
} from '@fun-code/validation';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { VerifiedAuthContext } from '../../common/types/request-context';
import { AuditLogService } from '../platform-ops/audit-log.service';
import { ProblemsRepository } from './problems.repository';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
  requestId?: string;
}

export interface CmsProblemDetail {
  problem: Problem;
  versions: ProblemVersion[];
  activeVersion: ProblemVersion | null;
  draftVersion: ProblemVersion | null;
}

const CMS_GLOBAL_ROLES: ReadonlySet<Role> = new Set([
  Role.SUPER_ADMIN,
  Role.PLATFORM_ADMIN,
  Role.CONTENT_REVIEWER,
]);

const LANGUAGE_ALIASES: Record<string, string[]> = {
  python: ['python', 'python-3.12', 'python3', 'py'],
  'python-3.12': ['python', 'python-3.12', 'python3', 'py'],
  cpp: ['cpp', 'cpp-17', 'c++', 'gcc'],
  'cpp-17': ['cpp', 'cpp-17', 'c++', 'gcc'],
  java: ['java', 'java-21'],
  'java-21': ['java', 'java-21'],
  javascript: ['javascript', 'js', 'node', 'node-22'],
  js: ['javascript', 'js', 'node', 'node-22'],
  'node-22': ['javascript', 'js', 'node', 'node-22'],
  typescript: ['typescript', 'ts', 'typescript-5'],
  'typescript-5': ['typescript', 'ts', 'typescript-5'],
  sql: ['sql', 'sqlite', 'sqlite-3', 'sql_readonly'],
  'sqlite-3': ['sql', 'sqlite', 'sqlite-3', 'sql_readonly'],
};

function matchesLanguageFilter(
  supportedLanguages: string[],
  requestedLanguage: string,
): boolean {
  const needle = requestedLanguage.trim().toLowerCase();
  const aliases = new Set(LANGUAGE_ALIASES[needle] ?? [needle]);
  return supportedLanguages.some((lang) => {
    const normalized = lang.trim().toLowerCase();
    if (aliases.has(normalized) || normalized === needle) {
      return true;
    }
    const langAliases = LANGUAGE_ALIASES[normalized];
    return langAliases ? langAliases.includes(needle) : false;
  });
}

@Injectable()
export class ProblemsService {
  constructor(
    @Inject(ProblemsRepository)
    private readonly problemsRepository: ProblemsRepository,
    @Inject(AuditLogService)
    private readonly auditLogService: AuditLogService,
  ) {}

  toPublicProblemSummary(
    problem: Problem,
    completionStatus?: ProblemCompletionStatus,
  ): PublicProblemSummary {
    return {
      id: problem.id,
      problemNumber: problem.problemNumber,
      slug: problem.slug,
      title: problem.title,
      difficulty: problem.difficulty,
      visibility: problem.visibility,
      status: problem.status,
      tags: [...problem.tags],
      skills: [...(problem.skills ?? [])],
      supportedLanguages: [...(problem.supportedLanguages ?? [])],
      submissionsCount: problem.submissionsCount ?? 0,
      currentVersionId: problem.currentVersionId,
      isPublic: problem.isPublic,
      publishedAt: problem.publishedAt,
      ...(completionStatus ? { completionStatus } : {}),
      createdAt: problem.createdAt,
      updatedAt: problem.updatedAt,
    };
  }

  toPublicProblemVersion(version: ProblemVersion): PublicProblemVersion {
    return {
      id: version.id,
      problemId: version.problemId,
      versionNumber: version.versionNumber,
      statementMarkdown: version.statementMarkdown,
      inputFormat: version.inputFormat,
      outputFormat: version.outputFormat,
      constraintsMarkdown: version.constraintsMarkdown,
      sampleTestCases: version.sampleTestCases.map((sample) => ({
        input: sample.input,
        expectedOutput: sample.expectedOutput,
        ...(sample.explanation !== undefined
          ? { explanation: sample.explanation }
          : {}),
      })),
      supportedLanguages: [...version.supportedLanguages],
      starterCodeByLanguage: { ...version.starterCodeByLanguage },
      timeLimitMs: version.timeLimitMs,
      memoryLimitMb: version.memoryLimitMb,
      ...(version.checkerConfig
        ? {
            checkerConfig: {
              type: version.checkerConfig.type,
              ...(version.checkerConfig.floatTolerance !== undefined
                ? { floatTolerance: version.checkerConfig.floatTolerance }
                : {}),
              ...(version.checkerConfig.sqlSchema !== undefined
                ? { sqlSchema: version.checkerConfig.sqlSchema }
                : {}),
            },
          }
        : {}),
      createdAt: version.createdAt,
      updatedAt: version.updatedAt,
    };
  }

  async listProblems(
    query: ListProblemsQueryInput,
    context?: {
      auth?: VerifiedAuthContext;
      tenantId?: string;
      role?: Role;
    },
  ): Promise<CursorPaginationResult<PublicProblemSummary>> {
    const callerGlobalRole = context?.auth?.globalRole;
    let effectiveRole = context?.role ?? callerGlobalRole;
    if (
      query.includeAll === true &&
      !effectiveRole &&
      context?.auth &&
      context.tenantId
    ) {
      const tenantRole = await this.problemsRepository.getUserTenantRole(
        context.auth.uid,
        context.tenantId,
      );
      const matchedRole = Object.values(Role).find((r) => r === tenantRole);
      if (matchedRole) {
        effectiveRole = matchedRole;
      }
    }
    const isCmsCaller =
      query.includeAll === true &&
      effectiveRole !== undefined &&
      (CMS_GLOBAL_ROLES.has(effectiveRole) ||
        effectiveRole === Role.COLLEGE_ADMIN);

    if (query.includeAll === true && !isCmsCaller) {
      throw new ForbiddenException({
        code: 'CMS_ACCESS_DENIED',
        message: 'Only authorized CMS roles may list unpublished problems',
      });
    }

    const topicFilter = (query.topic ?? query.tag)?.trim().toLowerCase();
    const skillFilter = query.skill?.trim().toLowerCase();
    const searchFilter = (query.search ?? query.q)?.trim().toLowerCase();
    const languageFilter = query.language?.trim();

    let accessibleTenantIds: string[] = [];
    let verifiedTenantId: string | undefined;
    if (context?.auth) {
      const hasGlobalCms =
        context.auth.globalRole !== undefined &&
        CMS_GLOBAL_ROLES.has(context.auth.globalRole);
      if (context.role && context.tenantId) {
        verifiedTenantId = context.tenantId;
        accessibleTenantIds = [context.tenantId];
      } else if (hasGlobalCms) {
        verifiedTenantId = context.tenantId;
        if (context.tenantId) {
          accessibleTenantIds = [context.tenantId];
        }
      } else {
        const activeIds =
          await this.problemsRepository.getUserActiveTenantIds(
            context.auth.uid,
          );
        if (context.tenantId && activeIds.includes(context.tenantId)) {
          verifiedTenantId = context.tenantId;
          accessibleTenantIds = [context.tenantId];
        } else {
          accessibleTenantIds = activeIds;
        }
      }
    }

    let completionMap: Map<string, 'SOLVED' | 'ATTEMPTED'> | undefined;
    if (context?.auth && (query.completionStatus || !isCmsCaller)) {
      completionMap = await this.problemsRepository.getUserCompletionMap(
        context.auth.uid,
        verifiedTenantId,
      );
    }

    const includeAllTenants =
      isCmsCaller &&
      effectiveRole !== undefined &&
      CMS_GLOBAL_ROLES.has(effectiveRole) &&
      !verifiedTenantId;

    const statuses = isCmsCaller
      ? query.status
        ? [query.status]
        : [
            ProblemStatus.DRAFT,
            ProblemStatus.IN_REVIEW,
            ProblemStatus.PUBLISHED,
            ProblemStatus.ARCHIVED,
          ]
      : [ProblemStatus.PUBLISHED];

    const page = await this.problemsRepository.listProblems({
      cursor: query.cursor,
      limit: query.limit,
      statuses,
      difficulty: query.difficulty,
      publicOnly: !context?.auth && !isCmsCaller,
      includeAllTenants,
      accessibleTenantIds,
      predicate: (problem) => {
        if (isCmsCaller && effectiveRole === Role.COLLEGE_ADMIN) {
          if (problem.tenantId !== context?.tenantId && !problem.isPublic) {
            return false;
          }
        }
        if (
          topicFilter &&
          !problem.tags.some((tag) => tag.toLowerCase() === topicFilter)
        ) {
          return false;
        }
        if (skillFilter) {
          const skills = problem.skills ?? [];
          const hasSkill =
            skills.some((s) => s.toLowerCase() === skillFilter) ||
            problem.tags.some((t) => t.toLowerCase() === skillFilter);
          if (!hasSkill) {
            return false;
          }
        }
        if (
          languageFilter &&
          !matchesLanguageFilter(
            problem.supportedLanguages ?? [],
            languageFilter,
          )
        ) {
          return false;
        }
        if (searchFilter) {
          const numStr =
            problem.problemNumber !== undefined
              ? String(problem.problemNumber)
              : '';
          const hit =
            problem.title.toLowerCase().includes(searchFilter) ||
            problem.slug.toLowerCase().includes(searchFilter) ||
            numStr.includes(searchFilter) ||
            problem.tags.some((t) => t.toLowerCase().includes(searchFilter));
          if (!hit) {
            return false;
          }
        }
        if (query.completionStatus && completionMap) {
          const status =
            completionMap.get(problem.id) ?? ProblemCompletionStatus.UNSOLVED;
          if (status !== query.completionStatus) {
            return false;
          }
        }
        return true;
      },
    });

    return {
      items: page.items.map((problem) => {
        const rawStatus = completionMap?.get(problem.id);
        const completionStatus = context?.auth
          ? rawStatus === 'SOLVED'
            ? ProblemCompletionStatus.SOLVED
            : rawStatus === 'ATTEMPTED'
              ? ProblemCompletionStatus.ATTEMPTED
              : ProblemCompletionStatus.UNSOLVED
          : undefined;
        return this.toPublicProblemSummary(problem, completionStatus);
      }),
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    };
  }

  async getPublishedProblemBySlugOrId(
    slugOrId: string,
    context?: {
      auth?: VerifiedAuthContext;
      tenantId?: string;
    },
  ): Promise<PublicProblemDetail> {
    const problem = await this.problemsRepository.findBySlugOrId(slugOrId);
    if (!problem || problem.status !== ProblemStatus.PUBLISHED) {
      throw new NotFoundException({
        code: 'PROBLEM_NOT_FOUND',
        message: `Published problem "${slugOrId}" was not found`,
      });
    }

    const isPublicProblem =
      problem.isPublic &&
      problem.visibility === ProblemVisibility.PUBLIC;

    if (!isPublicProblem) {
      let hasAccess = false;
      if (context?.auth) {
        if (
          context.auth.globalRole &&
          CMS_GLOBAL_ROLES.has(context.auth.globalRole)
        ) {
          hasAccess = true;
        } else {
          const tenantIds =
            await this.problemsRepository.getUserActiveTenantIds(
              context.auth.uid,
            );
          hasAccess = tenantIds.includes(problem.tenantId);
        }
      }

      if (!hasAccess) {
        throw new NotFoundException({
          code: 'PROBLEM_NOT_FOUND',
          message: `Published problem "${slugOrId}" was not found`,
        });
      }
    }

    if (!problem.currentVersionId) {
      throw new NotFoundException({
        code: 'PROBLEM_VERSION_NOT_FOUND',
        message: `No published version found for problem "${slugOrId}"`,
      });
    }

    const version = await this.problemsRepository.getVersion(
      problem.id,
      problem.currentVersionId,
    );
    if (!version) {
      throw new NotFoundException({
        code: 'PROBLEM_VERSION_NOT_FOUND',
        message: `Published version "${problem.currentVersionId}" was not found`,
      });
    }

    let completionStatus: ProblemCompletionStatus | undefined;
    if (context?.auth) {
      const completionMap = await this.problemsRepository.getUserCompletionMap(
        context.auth.uid,
        context.tenantId,
      );
      const raw = completionMap.get(problem.id);
      completionStatus =
        raw === 'SOLVED'
          ? ProblemCompletionStatus.SOLVED
          : raw === 'ATTEMPTED'
            ? ProblemCompletionStatus.ATTEMPTED
            : ProblemCompletionStatus.UNSOLVED;
    }

    return {
      problem: this.toPublicProblemSummary(problem, completionStatus),
      version: this.toPublicProblemVersion(version),
    };
  }

  async getCmsProblemDetail(
    problemId: string,
    actorRole: Role,
    tenantId?: string,
  ): Promise<CmsProblemDetail> {
    const problem = await this.requireProblemAccess(
      problemId,
      actorRole,
      tenantId,
    );
    const versions = await this.problemsRepository.listVersions(problem.id);
    const activeVersion = problem.currentVersionId
      ? (versions.find((v) => v.id === problem.currentVersionId) ?? null)
      : null;
    const draftVersion = problem.draftVersionId
      ? (versions.find((v) => v.id === problem.draftVersionId) ?? null)
      : (versions.find((v) => v.status !== ProblemStatus.PUBLISHED) ?? null);

    return {
      problem,
      versions,
      activeVersion,
      draftVersion,
    };
  }

  async createProblem(
    auth: VerifiedAuthContext,
    actorRole: Role,
    input: CreateCmsProblemInput,
    tenantId?: string,
    meta?: RequestMeta,
  ): Promise<CmsProblemDetail> {
    const resolvedTenantId = this.resolveWriteTenantId(
      actorRole,
      tenantId,
      input.visibility,
      input.isPublic,
    );

    if (
      input.status !== ProblemStatus.DRAFT &&
      input.status !== ProblemStatus.IN_REVIEW
    ) {
      throw new BadRequestException({
        code: 'INVALID_INITIAL_STATUS',
        message:
          'New problems must start in DRAFT or IN_REVIEW state before publishing',
      });
    }

    const problemNumber =
      input.problemNumber ??
      (await this.problemsRepository.getNextProblemNumber());

    const visibility =
      actorRole === Role.COLLEGE_ADMIN
        ? input.visibility === ProblemVisibility.PRIVATE
          ? ProblemVisibility.PRIVATE
          : ProblemVisibility.TENANT
        : input.visibility;

    const isPublic =
      actorRole === Role.COLLEGE_ADMIN
        ? false
        : visibility === ProblemVisibility.PUBLIC && input.isPublic;

    const versionInput = input.version
      ? {
          tenantId: resolvedTenantId,
          status: input.status,
          statementMarkdown: input.version.statementMarkdown,
          inputFormat: input.version.inputFormat,
          outputFormat: input.version.outputFormat,
          constraintsMarkdown: input.version.constraintsMarkdown,
          sampleTestCases: input.version.sampleTestCases,
          supportedLanguages: input.version.supportedLanguages,
          starterCodeByLanguage: input.version.starterCodeByLanguage,
          timeLimitMs: input.version.timeLimitMs,
          memoryLimitMb: input.version.memoryLimitMb,
          checkerConfig: input.version.checkerConfig ?? {
            type: CheckerType.WHITESPACE,
          },
          createdBy: auth.uid,
        }
      : undefined;

    const { problem, version } = await this.problemsRepository.createProblem(
      {
        tenantId: resolvedTenantId,
        problemNumber,
        slug: input.slug,
        title: input.title,
        difficulty: input.difficulty,
        visibility,
        status: input.status,
        tags: input.tags,
        skills: input.skills,
        supportedLanguages: input.version?.supportedLanguages ?? [],
        submissionsCount: 0,
        authorId: auth.uid,
        isPublic,
      },
      versionInput,
    );

    await this.auditLogService.record({
      tenantId: resolvedTenantId,
      actorId: auth.uid,
      actorRole,
      action: 'PROBLEM_CREATED',
      targetType: 'problem',
      targetId: problem.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        slug: problem.slug,
        title: problem.title,
        status: problem.status,
        visibility: problem.visibility,
        versionId: version?.id,
      },
    });

    return {
      problem,
      versions: version ? [version] : [],
      activeVersion: null,
      draftVersion: version ?? null,
    };
  }

  async updateProblem(
    problemId: string,
    auth: VerifiedAuthContext,
    actorRole: Role,
    input: UpdateCmsProblemInput,
    tenantId?: string,
    meta?: RequestMeta,
  ): Promise<CmsProblemDetail> {
    const existing = await this.requireProblemAccess(
      problemId,
      actorRole,
      tenantId,
    );

    if (actorRole === Role.COLLEGE_ADMIN) {
      if (
        input.visibility === ProblemVisibility.PUBLIC ||
        input.isPublic === true
      ) {
        throw new ForbiddenException({
          code: 'COLLEGE_ADMIN_LOCAL_ONLY',
          message:
            'College Admins may only manage local tenant/private problems',
        });
      }
    }

    let nextStatus = existing.status;
    if (input.status !== undefined && input.status !== existing.status) {
      this.assertValidPatchTransition(existing, input.status);
      nextStatus = input.status;
    }

    let draftVersionId = existing.draftVersionId;
    let createdNewDraftVersion: ProblemVersion | null = null;
    let supportedLanguages = existing.supportedLanguages;

    if (input.version) {
      const targetDraft = draftVersionId
        ? await this.problemsRepository.getVersion(existing.id, draftVersionId)
        : null;

      if (targetDraft && targetDraft.status !== ProblemStatus.PUBLISHED) {
        const mergedSupported =
          input.version.supportedLanguages ?? targetDraft.supportedLanguages;
        const updatedDraft = await this.problemsRepository.updateMutableVersion(
          existing.id,
          targetDraft.id,
          {
            statementMarkdown: input.version.statementMarkdown,
            inputFormat: input.version.inputFormat,
            outputFormat: input.version.outputFormat,
            constraintsMarkdown: input.version.constraintsMarkdown,
            sampleTestCases: input.version.sampleTestCases,
            supportedLanguages: input.version.supportedLanguages,
            starterCodeByLanguage: input.version.starterCodeByLanguage,
            timeLimitMs: input.version.timeLimitMs,
            memoryLimitMb: input.version.memoryLimitMb,
            checkerConfig: input.version.checkerConfig,
            ...(nextStatus === ProblemStatus.IN_REVIEW
              ? { status: ProblemStatus.IN_REVIEW }
              : {}),
          },
        );
        draftVersionId = updatedDraft.id;
        if (existing.status !== ProblemStatus.PUBLISHED) {
          supportedLanguages = mergedSupported;
        }
      } else {
        // Published version is immutable -> create a brand-new draft version
        const baseVersion = existing.currentVersionId
          ? await this.problemsRepository.getVersion(
              existing.id,
              existing.currentVersionId,
            )
          : null;

        const statementMarkdown =
          input.version.statementMarkdown ?? baseVersion?.statementMarkdown;
        const sampleTestCases =
          input.version.sampleTestCases ?? baseVersion?.sampleTestCases;
        const nextSupportedLanguages =
          input.version.supportedLanguages ??
          baseVersion?.supportedLanguages ??
          ['python-3.12'];

        if (!statementMarkdown || !sampleTestCases?.length) {
          throw new BadRequestException({
            code: 'VERSION_CONTENT_INCOMPLETE',
            message:
              'Creating a new problem version requires statementMarkdown and at least one sample test case',
          });
        }

        createdNewDraftVersion = await this.problemsRepository.createNewVersion(
          existing.id,
          {
            tenantId: existing.tenantId,
            status:
              nextStatus === ProblemStatus.IN_REVIEW
                ? ProblemStatus.IN_REVIEW
                : ProblemStatus.DRAFT,
            statementMarkdown,
            inputFormat:
              input.version.inputFormat ??
              baseVersion?.inputFormat ??
              'Standard input',
            outputFormat:
              input.version.outputFormat ??
              baseVersion?.outputFormat ??
              'Standard output',
            constraintsMarkdown:
              input.version.constraintsMarkdown ??
              baseVersion?.constraintsMarkdown ??
              'Standard constraints',
            sampleTestCases,
            supportedLanguages: nextSupportedLanguages,
            starterCodeByLanguage:
              input.version.starterCodeByLanguage ??
              baseVersion?.starterCodeByLanguage ??
              {},
            timeLimitMs:
              input.version.timeLimitMs ?? baseVersion?.timeLimitMs ?? 2000,
            memoryLimitMb:
              input.version.memoryLimitMb ?? baseVersion?.memoryLimitMb ?? 256,
            checkerConfig: input.version.checkerConfig ??
              baseVersion?.checkerConfig ?? { type: CheckerType.WHITESPACE },
            createdBy: auth.uid,
          },
        );
        draftVersionId = createdNewDraftVersion.id;
        if (existing.status !== ProblemStatus.PUBLISHED) {
          supportedLanguages = createdNewDraftVersion.supportedLanguages;
        }
      }
    } else if (
      nextStatus !== existing.status &&
      draftVersionId &&
      (nextStatus === ProblemStatus.IN_REVIEW ||
        nextStatus === ProblemStatus.DRAFT)
    ) {
      const targetDraft = await this.problemsRepository.getVersion(
        existing.id,
        draftVersionId,
      );
      if (targetDraft && targetDraft.status !== ProblemStatus.PUBLISHED) {
        await this.problemsRepository.updateMutableVersion(
          existing.id,
          targetDraft.id,
          { status: nextStatus },
        );
      }
    }

    const updatedProblem = await this.problemsRepository.updateProblem(
      existing.id,
      {
        problemNumber: input.problemNumber,
        slug: input.slug,
        title: input.title,
        difficulty: input.difficulty,
        visibility: input.visibility,
        status: nextStatus,
        tags: input.tags,
        skills: input.skills,
        isPublic:
          input.visibility !== undefined &&
          input.visibility !== ProblemVisibility.PUBLIC
            ? false
            : input.isPublic,
        draftVersionId,
        supportedLanguages,
      },
    );

    await this.auditLogService.record({
      tenantId: existing.tenantId,
      actorId: auth.uid,
      actorRole,
      action: createdNewDraftVersion
        ? 'PROBLEM_DRAFT_VERSION_CREATED'
        : nextStatus !== existing.status
          ? 'PROBLEM_STATUS_CHANGED'
          : 'PROBLEM_UPDATED',
      targetType: 'problem',
      targetId: existing.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        previousStatus: existing.status,
        newStatus: updatedProblem.status,
        draftVersionId: updatedProblem.draftVersionId,
        currentVersionId: updatedProblem.currentVersionId,
        newDraftVersionId: createdNewDraftVersion?.id,
      },
    });

    return this.getCmsProblemDetail(existing.id, actorRole, tenantId);
  }

  async reviewProblem(
    problemId: string,
    auth: VerifiedAuthContext,
    actorRole: Role,
    input: ReviewProblemInput,
    tenantId?: string,
    meta?: RequestMeta,
  ): Promise<CmsProblemDetail> {
    const existing = await this.requireProblemAccess(
      problemId,
      actorRole,
      tenantId,
    );

    const targetVersionId =
      input.versionId ?? existing.draftVersionId ?? existing.currentVersionId;
    if (!targetVersionId) {
      throw new BadRequestException({
        code: 'NO_VERSION_TO_REVIEW',
        message: 'Problem has no version available to review',
      });
    }

    const targetVersion = await this.problemsRepository.getVersion(
      existing.id,
      targetVersionId,
    );
    if (!targetVersion) {
      throw new NotFoundException({
        code: 'PROBLEM_VERSION_NOT_FOUND',
        message: `Problem version "${targetVersionId}" was not found`,
      });
    }

    const isProblemInReview =
      existing.status === ProblemStatus.IN_REVIEW ||
      targetVersion.status === ProblemStatus.IN_REVIEW;

    if (!isProblemInReview) {
      throw new BadRequestException({
        code: 'INVALID_PROBLEM_STATE_TRANSITION',
        message:
          'Problem or target draft version must be in IN_REVIEW (REVIEW) state before reviewing',
      });
    }

    const reviewedAt = new Date().toISOString();

    if (input.action === ProblemReviewAction.APPROVE) {
      if (targetVersion.status !== ProblemStatus.PUBLISHED) {
        await this.problemsRepository.updateMutableVersion(
          existing.id,
          targetVersion.id,
          {
            status: ProblemStatus.PUBLISHED,
            reviewComment: input.reason ?? 'Approved',
            reviewedBy: auth.uid,
            reviewedAt,
            publishedAt: reviewedAt,
          },
        );
      }

      await this.problemsRepository.updateProblem(existing.id, {
        status: ProblemStatus.PUBLISHED,
        currentVersionId: targetVersion.id,
        draftVersionId: undefined,
        supportedLanguages: targetVersion.supportedLanguages,
        publishedAt: existing.publishedAt ?? reviewedAt,
        reviewedBy: auth.uid,
        reviewedAt,
        reviewDecision: ProblemReviewAction.APPROVE,
        reviewComment: input.reason ?? 'Approved',
      });
    } else {
      const nextDraftStatus = ProblemStatus.DRAFT;
      if (targetVersion.status !== ProblemStatus.PUBLISHED) {
        await this.problemsRepository.updateMutableVersion(
          existing.id,
          targetVersion.id,
          {
            status: nextDraftStatus,
            reviewComment: input.reason,
            reviewedBy: auth.uid,
            reviewedAt,
          },
        );
      }

      // If problem already had a live published version, keep live status PUBLISHED while moving draft back to DRAFT
      const nextProblemStatus =
        existing.currentVersionId &&
        existing.currentVersionId !== targetVersion.id &&
        existing.status === ProblemStatus.PUBLISHED
          ? ProblemStatus.PUBLISHED
          : ProblemStatus.DRAFT;

      await this.problemsRepository.updateProblem(existing.id, {
        status: nextProblemStatus,
        reviewedBy: auth.uid,
        reviewedAt,
        reviewDecision: input.action,
        reviewComment: input.reason,
      });
    }

    await this.auditLogService.record({
      tenantId: existing.tenantId,
      actorId: auth.uid,
      actorRole,
      action: 'PROBLEM_REVIEWED',
      targetType: 'problem',
      targetId: existing.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        decision: input.action,
        versionId: targetVersion.id,
        reason: input.reason,
      },
    });

    return this.getCmsProblemDetail(existing.id, actorRole, tenantId);
  }

  async getTestSuiteForCms(
    problemId: string,
    actorRole: Role,
    tenantId?: string,
    versionId?: string,
  ): Promise<TestSuite | null> {
    const problem = await this.requireProblemAccess(
      problemId,
      actorRole,
      tenantId,
    );
    return this.problemsRepository.getTestSuite(
      problem.id,
      versionId ?? problem.draftVersionId ?? problem.currentVersionId,
    );
  }

  async upsertTestSuite(
    problemId: string,
    auth: VerifiedAuthContext,
    actorRole: Role,
    input: UpsertTestSuiteInput,
    tenantId?: string,
    meta?: RequestMeta,
  ): Promise<TestSuite> {
    const problem = await this.requireProblemAccess(
      problemId,
      actorRole,
      tenantId,
    );

    const targetVersionId =
      input.problemVersionId ??
      problem.draftVersionId ??
      problem.currentVersionId;
    if (!targetVersionId) {
      throw new BadRequestException({
        code: 'PROBLEM_VERSION_REQUIRED',
        message: 'A problem version must exist before attaching a test suite',
      });
    }

    const version = await this.problemsRepository.getVersion(
      problem.id,
      targetVersionId,
    );
    if (!version) {
      throw new NotFoundException({
        code: 'PROBLEM_VERSION_NOT_FOUND',
        message: `Problem version "${targetVersionId}" was not found`,
      });
    }

    const suite = await this.problemsRepository.upsertTestSuite(problem.id, {
      tenantId: problem.tenantId,
      problemVersionId: version.id,
      testCases: input.testCases,
      privateEditorialMarkdown: input.privateEditorialMarkdown,
      createdBy: auth.uid,
      suiteId: version.id,
    });

    const hiddenCount = suite.testCases.filter((tc) => tc.isHidden).length;

    await this.auditLogService.record({
      tenantId: problem.tenantId,
      actorId: auth.uid,
      actorRole,
      action: 'TEST_SUITE_UPDATED',
      targetType: 'testSuite',
      targetId: suite.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        problemId: problem.id,
        problemVersionId: version.id,
        totalTestCases: suite.testCases.length,
        hiddenTestCases: hiddenCount,
        hasPrivateEditorial: Boolean(suite.privateEditorialMarkdown?.trim()),
      },
    });

    return suite;
  }

  async deleteProblem(
    problemId: string,
    auth: VerifiedAuthContext,
    actorRole: Role,
    tenantId?: string,
    meta?: RequestMeta,
  ): Promise<{ id: string; deleted: true }> {
    const existing = await this.requireProblemAccess(
      problemId,
      actorRole,
      tenantId,
    );

    await this.problemsRepository.updateProblem(existing.id, {
      status: ProblemStatus.ARCHIVED,
      deletedAt: new Date().toISOString(),
    });

    await this.auditLogService.record({
      tenantId: existing.tenantId,
      actorId: auth.uid,
      actorRole,
      action: 'PROBLEM_DELETED',
      targetType: 'problem',
      targetId: existing.id,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      changes: {
        slug: existing.slug,
        previousStatus: existing.status,
      },
    });

    return { id: existing.id, deleted: true };
  }

  private resolveWriteTenantId(
    actorRole: Role,
    tenantId: string | undefined,
    visibility: ProblemVisibility,
    isPublic: boolean,
  ): string {
    if (actorRole === Role.COLLEGE_ADMIN) {
      if (!tenantId) {
        throw new BadRequestException({
          code: 'TENANT_CONTEXT_REQUIRED',
          message: 'College Admin must provide x-tenant-id for local problems',
        });
      }
      if (visibility === ProblemVisibility.PUBLIC || isPublic) {
        throw new ForbiddenException({
          code: 'COLLEGE_ADMIN_LOCAL_ONLY',
          message:
            'College Admins may only create local TENANT or PRIVATE problems',
        });
      }
      return tenantId;
    }

    return tenantId ?? 'platform';
  }

  private async requireProblemAccess(
    problemId: string,
    actorRole: Role,
    tenantId?: string,
  ): Promise<Problem> {
    const problem = await this.problemsRepository.findBySlugOrId(problemId);
    if (!problem) {
      throw new NotFoundException({
        code: 'PROBLEM_NOT_FOUND',
        message: `Problem "${problemId}" was not found`,
      });
    }

    if (actorRole === Role.COLLEGE_ADMIN) {
      if (!tenantId || problem.tenantId !== tenantId) {
        throw new ForbiddenException({
          code: 'PROBLEM_TENANT_ACCESS_DENIED',
          message: 'College Admin may only manage problems in their own tenant',
        });
      }
    }

    return problem;
  }

  private assertValidPatchTransition(
    existing: Problem,
    nextStatus: ProblemStatus,
  ): void {
    const current = existing.status;

    switch (current) {
      case ProblemStatus.DRAFT:
        if (
          nextStatus === ProblemStatus.IN_REVIEW ||
          nextStatus === ProblemStatus.ARCHIVED
        ) {
          return;
        }
        break;
      case ProblemStatus.IN_REVIEW:
        if (
          nextStatus === ProblemStatus.DRAFT ||
          nextStatus === ProblemStatus.ARCHIVED
        ) {
          return;
        }
        break;
      case ProblemStatus.PUBLISHED:
        if (nextStatus === ProblemStatus.ARCHIVED) {
          return;
        }
        break;
      case ProblemStatus.ARCHIVED:
        if (
          nextStatus === ProblemStatus.DRAFT ||
          (nextStatus === ProblemStatus.PUBLISHED &&
            Boolean(existing.currentVersionId))
        ) {
          return;
        }
        break;
    }

    throw new BadRequestException({
      code: 'INVALID_PROBLEM_STATE_TRANSITION',
      message: `Cannot transition problem from ${current} to ${nextStatus} via PATCH`,
    });
  }
}
