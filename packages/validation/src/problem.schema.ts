import {
  CheckerType,
  DifficultyLevel,
  ProblemCompletionStatus,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVisibility,
} from '@fun-code/contracts';
import { z } from 'zod';
import { nonEmptyStringSchema, slugSchema } from './common.schema.js';

function normalizeProblemStatusInput(value: unknown): unknown {
  if (typeof value === 'string' && value.trim().toUpperCase() === 'REVIEW') {
    return ProblemStatus.IN_REVIEW;
  }
  return value;
}

export const problemStatusInputSchema = z.preprocess(
  normalizeProblemStatusInput,
  z.nativeEnum(ProblemStatus),
);

function normalizeCheckerTypeInput(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === 'exact') return CheckerType.EXACT;
  if (normalized === 'whitespace') return CheckerType.WHITESPACE;
  if (normalized === 'float') return CheckerType.FLOAT;
  if (normalized === 'sql' || normalized === 'sql_readonly') {
    return CheckerType.SQL_READONLY;
  }
  return value.trim().toUpperCase();
}

export const checkerTypeInputSchema = z.preprocess(
  normalizeCheckerTypeInput,
  z.nativeEnum(CheckerType),
);

export const cmsCheckerConfigSchema = z
  .object({
    type: checkerTypeInputSchema.default(CheckerType.WHITESPACE),
    floatTolerance: z.number().positive().max(1).optional(),
    sqlSchema: z.string().max(50000).optional(),
    sqlSeed: z.string().max(100000).optional(),
  })
  .strict();

export const sampleTestCaseSchema = z
  .object({
    input: z.string(),
    expectedOutput: z.string(),
    explanation: z.string().max(1000).optional(),
  })
  .strict();

export const testCaseDefinitionSchema = z
  .object({
    id: nonEmptyStringSchema,
    input: z.string(),
    expectedOutput: z.string(),
    isHidden: z.boolean(),
    weight: z.number().positive().max(1000),
    category: z.enum(['sample', 'hidden', 'boundary', 'stress']).optional(),
    explanation: z.string().max(1000).optional(),
    sqlSchema: z.string().max(50000).optional(),
    sqlSeed: z.string().max(100000).optional(),
  })
  .strict();

export const createProblemSchema = z
  .object({
    slug: slugSchema,
    title: z.string().trim().min(3).max(160),
    difficulty: z.nativeEnum(DifficultyLevel),
    visibility: z.nativeEnum(ProblemVisibility).default(ProblemVisibility.TENANT),
    status: z.nativeEnum(ProblemStatus).default(ProblemStatus.DRAFT),
    tags: z.array(nonEmptyStringSchema).max(20).default([]),
    isPublic: z.boolean().default(false),
  })
  .strict();

export const updateProblemSchema = z
  .object({
    slug: slugSchema.optional(),
    title: z.string().trim().min(3).max(160).optional(),
    difficulty: z.nativeEnum(DifficultyLevel).optional(),
    visibility: z.nativeEnum(ProblemVisibility).optional(),
    status: z.nativeEnum(ProblemStatus).optional(),
    tags: z.array(nonEmptyStringSchema).max(20).optional(),
    currentVersionId: nonEmptyStringSchema.optional(),
    isPublic: z.boolean().optional(),
  })
  .strict();

export const createProblemVersionSchema = z
  .object({
    problemId: nonEmptyStringSchema,
    versionNumber: z.number().int().positive(),
    statementMarkdown: z.string().trim().min(10).max(50000),
    inputFormat: z.string().trim().min(1).max(5000),
    outputFormat: z.string().trim().min(1).max(5000),
    constraintsMarkdown: z.string().trim().min(1).max(5000),
    sampleTestCases: z.array(sampleTestCaseSchema).min(1).max(20),
    supportedLanguages: z.array(nonEmptyStringSchema).min(1).max(20),
    starterCodeByLanguage: z.record(z.string(), z.string()),
    timeLimitMs: z.number().int().min(100).max(30000),
    memoryLimitMb: z.number().int().min(16).max(2048),
  })
  .strict();

export const createTestSuiteSchema = z
  .object({
    problemId: nonEmptyStringSchema,
    problemVersionId: nonEmptyStringSchema,
    testCases: z.array(testCaseDefinitionSchema).min(1).max(200),
  })
  .strict();

export const updateTestSuiteSchema = z
  .object({
    testCases: z.array(testCaseDefinitionSchema).min(1).max(200),
  })
  .strict();

export const languageRuntimeConfigSchema = z
  .object({
    languageId: nonEmptyStringSchema,
    displayName: nonEmptyStringSchema,
    version: nonEmptyStringSchema,
    dockerImage: nonEmptyStringSchema,
    compileCmd: z.string().min(1).nullable(),
    runCmd: nonEmptyStringSchema,
    cpuLimit: z.number().positive().max(16),
    memoryMb: z.number().int().min(16).max(4096),
    timeoutMs: z.number().int().min(100).max(60000),
    enabled: z.boolean(),
    starterTemplate: z.string(),
  })
  .strict();

export const updateRuntimeStatusSchema = z
  .object({
    enabled: z.boolean(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const problemVersionPayloadSchema = z
  .object({
    statementMarkdown: z.string().trim().min(10).max(50000),
    inputFormat: z.string().trim().min(1).max(5000).default('Standard input'),
    outputFormat: z.string().trim().min(1).max(5000).default('Standard output'),
    constraintsMarkdown: z.string().trim().min(1).max(5000).default('Standard constraints'),
    sampleTestCases: z.array(sampleTestCaseSchema).min(1).max(20),
    supportedLanguages: z.array(nonEmptyStringSchema).min(1).max(20),
    starterCodeByLanguage: z.record(z.string(), z.string()),
    timeLimitMs: z.number().int().min(100).max(30000).default(2000),
    memoryLimitMb: z.number().int().min(16).max(2048).default(256),
    checkerConfig: cmsCheckerConfigSchema.optional(),
  })
  .strict();

export const createCmsProblemSchema = z
  .object({
    problemNumber: z.number().int().positive().max(100000).optional(),
    slug: slugSchema,
    title: z.string().trim().min(3).max(160),
    difficulty: z.nativeEnum(DifficultyLevel),
    visibility: z.nativeEnum(ProblemVisibility).default(ProblemVisibility.PUBLIC),
    status: problemStatusInputSchema.default(ProblemStatus.DRAFT),
    tags: z.array(nonEmptyStringSchema).max(20).default([]),
    skills: z.array(nonEmptyStringSchema).max(20).default([]),
    isPublic: z.boolean().default(true),
    version: problemVersionPayloadSchema.optional(),
  })
  .strict();

export const updateCmsProblemSchema = z
  .object({
    problemNumber: z.number().int().positive().max(100000).optional(),
    slug: slugSchema.optional(),
    title: z.string().trim().min(3).max(160).optional(),
    difficulty: z.nativeEnum(DifficultyLevel).optional(),
    visibility: z.nativeEnum(ProblemVisibility).optional(),
    status: problemStatusInputSchema.optional(),
    tags: z.array(nonEmptyStringSchema).max(20).optional(),
    skills: z.array(nonEmptyStringSchema).max(20).optional(),
    isPublic: z.boolean().optional(),
    version: problemVersionPayloadSchema.partial().optional(),
  })
  .strict();

export const reviewProblemSchema = z
  .object({
    action: z.nativeEnum(ProblemReviewAction),
    reason: z.string().trim().min(3).max(2000).optional(),
    versionId: nonEmptyStringSchema.optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      (val.action === ProblemReviewAction.REJECT ||
        val.action === ProblemReviewAction.REQUEST_CHANGES) &&
      (!val.reason || val.reason.trim().length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'A reason (min 3 characters) is required when rejecting or requesting changes',
      });
    }
  });

export const upsertTestSuiteSchema = z
  .object({
    problemVersionId: nonEmptyStringSchema.optional(),
    testCases: z.array(testCaseDefinitionSchema).min(1).max(200),
    privateEditorialMarkdown: z.string().max(50000).optional(),
  })
  .strict();

export const listProblemsQuerySchema = z
  .object({
    cursor: z.string().trim().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    difficulty: z.nativeEnum(DifficultyLevel).optional(),
    topic: z.string().trim().min(1).optional(),
    tag: z.string().trim().min(1).optional(),
    language: z.string().trim().min(1).optional(),
    skill: z.string().trim().min(1).optional(),
    completionStatus: z.nativeEnum(ProblemCompletionStatus).optional(),
    status: problemStatusInputSchema.optional(),
    search: z.string().trim().min(1).max(160).optional(),
    q: z.string().trim().min(1).max(160).optional(),
    includeAll: z
      .preprocess((val) => val === true || val === 'true', z.boolean())
      .optional(),
  })
  .strict();

export type CreateProblemInput = z.infer<typeof createProblemSchema>;
export type UpdateProblemInput = z.infer<typeof updateProblemSchema>;
export type CreateProblemVersionInput = z.infer<
  typeof createProblemVersionSchema
>;
export type CreateTestSuiteInput = z.infer<typeof createTestSuiteSchema>;
export type UpdateTestSuiteInput = z.infer<typeof updateTestSuiteSchema>;
export type LanguageRuntimeConfigInput = z.infer<
  typeof languageRuntimeConfigSchema
>;
export type UpdateRuntimeStatusInput = z.infer<
  typeof updateRuntimeStatusSchema
>;
export type CmsCheckerConfigInput = z.infer<typeof cmsCheckerConfigSchema>;
export type ProblemVersionPayloadInput = z.infer<
  typeof problemVersionPayloadSchema
>;
export type CreateCmsProblemInput = z.infer<typeof createCmsProblemSchema>;
export type UpdateCmsProblemInput = z.infer<typeof updateCmsProblemSchema>;
export type ReviewProblemInput = z.infer<typeof reviewProblemSchema>;
export type UpsertTestSuiteInput = z.infer<typeof upsertTestSuiteSchema>;
export type ListProblemsQueryInput = z.infer<typeof listProblemsQuerySchema>;
