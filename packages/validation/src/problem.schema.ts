import {
  DifficultyLevel,
  ProblemStatus,
  ProblemVisibility,
} from '@fun-code/contracts';
import { z } from 'zod';
import { nonEmptyStringSchema, slugSchema } from './common.schema.js';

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
