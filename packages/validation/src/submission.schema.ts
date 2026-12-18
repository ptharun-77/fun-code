import { CheckerType, SubmissionStatus, Verdict } from '@fun-code/contracts';
import { z } from 'zod';
import { isoDatetimeSchema, nonEmptyStringSchema } from './common.schema.js';

export const createSubmissionSchema = z
  .object({
    problemId: nonEmptyStringSchema,
    problemVersionId: nonEmptyStringSchema,
    languageId: nonEmptyStringSchema,
    sourceCode: z
      .string()
      .min(1, 'Source code cannot be empty')
      .max(65536, 'Source code exceeds maximum size'),
    contestId: nonEmptyStringSchema.optional(),
    assignmentId: nonEmptyStringSchema.optional(),
    assessmentId: nonEmptyStringSchema.optional(),
  })
  .strict();

export const checkerConfigSchema = z
  .object({
    type: z.nativeEnum(CheckerType),
    floatTolerance: z.number().positive().max(1).optional(),
    sqlSchema: z.string().max(100000).optional(),
    sqlSeed: z.string().max(200000).optional(),
  })
  .strict();

export const updateSubmissionStatusSchema = z
  .object({
    status: z.nativeEnum(SubmissionStatus),
    verdict: z.nativeEnum(Verdict).optional(),
    score: z.number().min(0).max(100).optional(),
    passedTestCount: z.number().int().nonnegative().optional(),
    totalTestCount: z.number().int().nonnegative().optional(),
    passedCount: z.number().int().nonnegative().optional(),
    totalCount: z.number().int().nonnegative().optional(),
    executionTimeMs: z.number().nonnegative().optional(),
    memoryUsedKb: z.number().nonnegative().optional(),
    runtimeMs: z.number().nonnegative().optional(),
    memoryKb: z.number().nonnegative().optional(),
    compileOutput: z.string().max(16384).optional(),
    errorMessage: z.string().max(4096).optional(),
    completedAt: isoDatetimeSchema.optional(),
  })
  .strict();

export const submissionStatusEventSchema = z
  .object({
    submissionId: nonEmptyStringSchema,
    tenantId: nonEmptyStringSchema,
    userId: nonEmptyStringSchema.optional(),
    status: z.nativeEnum(SubmissionStatus),
    verdict: z.nativeEnum(Verdict).optional(),
    updatedAt: isoDatetimeSchema,
    executionTimeMs: z.number().nonnegative().optional(),
    memoryUsedKb: z.number().nonnegative().optional(),
    errorMessage: z.string().max(4096).optional(),
  })
  .strict();

export type CreateSubmissionInput = z.infer<typeof createSubmissionSchema>;
export type UpdateSubmissionStatusInput = z.infer<
  typeof updateSubmissionStatusSchema
>;
export type SubmissionStatusEventInput = z.infer<
  typeof submissionStatusEventSchema
>;
