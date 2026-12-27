import { DifficultyLevel, Verdict } from '@fun-code/contracts';
import { z } from 'zod';
import { isoDatetimeSchema, nonEmptyStringSchema } from './common.schema.js';

export const growthScoreComponentsSchema = z
  .object({
    problemSolving: z.number().min(0).max(100),
    skillMastery: z.number().min(0).max(100),
    difficultyProgression: z.number().min(0).max(100),
    consistency: z.number().min(0).max(100),
    contest: z.number().min(0).max(100),
    assessment: z.number().min(0).max(100),
    codeQuality: z.number().min(0).max(100),
  })
  .strict();

export const evaluateGrowthScoreSchema = z
  .object({
    components: growthScoreComponentsSchema,
    evidenceCount: z.number().int().nonnegative().default(0),
    version: nonEmptyStringSchema.optional(),
  })
  .strict();

export const recommendationOverrideSchema = z
  .object({
    action: z.enum(['PIN', 'OVERRIDE', 'DISMISS']),
    reason: z.string().trim().min(3).max(500),
    targetSkillId: nonEmptyStringSchema.optional(),
    customTitle: z.string().trim().min(2).max(160).optional(),
    practiceSetTitle: z.string().trim().min(2).max(160).optional(),
    targetMastery: z.number().min(0).max(100).optional(),
  })
  .strict();

export const analyticsExportQuerySchema = z
  .object({
    format: z.enum(['csv']).default('csv'),
  })
  .strict();

export const growthEventJobSchema = z
  .object({
    submissionId: nonEmptyStringSchema,
    tenantId: nonEmptyStringSchema,
    userId: nonEmptyStringSchema,
    problemId: nonEmptyStringSchema,
    problemVersionId: nonEmptyStringSchema,
    verdict: z.nativeEnum(Verdict),
    score: z.number().min(0).max(100),
    passedCount: z.number().int().nonnegative(),
    totalCount: z.number().int().nonnegative(),
    completedAt: isoDatetimeSchema,
    idempotencyKey: nonEmptyStringSchema,
    eventType: z.enum(['growthEvent', 'submission.completed']).optional(),
    skillIds: z.array(nonEmptyStringSchema).max(20).optional(),
    difficulty: z.nativeEnum(DifficultyLevel).optional(),
    language: z.string().trim().min(1).max(64).optional(),
    departmentId: nonEmptyStringSchema.optional(),
    batchId: nonEmptyStringSchema.optional(),
    sectionId: nonEmptyStringSchema.optional(),
    codeQualityScore: z.number().min(0).max(100).optional(),
    contestScore: z.number().min(0).max(100).optional(),
    assessmentScore: z.number().min(0).max(100).optional(),
    courseCompletionRate: z.number().min(0).max(100).optional(),
    consistencyStreakDays: z.number().int().nonnegative().optional(),
    assignmentCompletedDelta: z.number().int().nonnegative().optional(),
  })
  .strict();

export type EvaluateGrowthScoreInput = z.infer<typeof evaluateGrowthScoreSchema>;
export type RecommendationOverrideInput = z.infer<
  typeof recommendationOverrideSchema
>;
export type AnalyticsExportQueryInput = z.infer<
  typeof analyticsExportQuerySchema
>;
export type GrowthEventJobInput = z.infer<typeof growthEventJobSchema>;
