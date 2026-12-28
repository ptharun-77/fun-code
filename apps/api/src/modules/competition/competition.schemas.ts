import { z } from 'zod';

export const contestScopeSchema = z.enum([
  'GLOBAL',
  'COLLEGE',
  'DEPARTMENT',
  'BATCH',
  'PRIVATE',
]);
export type ContestScope = z.infer<typeof contestScopeSchema>;

export const createContestSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(2_000).optional(),
    scope: contestScopeSchema,
    startAt: z.string().min(1).max(64),
    endAt: z.string().min(1).max(64),
    durationMinutes: z.number().int().min(1).max(1_440),
    problemSet: z.array(z.string().min(1).max(128)).min(1),
    penaltyMinutesPerWrong: z.number().int().min(0).max(120).default(10),
    tieBreakRule: z
      .enum(['SCORE_THEN_TIME', 'SCORE_THEN_PENALTY', 'SCORE_THEN_EARLIEST'])
      .default('SCORE_THEN_TIME'),
    aiPolicy: z.enum(['DISABLED', 'GUIDED', 'DEBUG_ONLY', 'FULL']).default('DISABLED'),
  })
  .strict();
export type CreateContestInput = z.infer<typeof createContestSchema>;

export const updateLeaderboardScoreSchema = z
  .object({
    userId: z.string().min(1).max(128),
    displayName: z.string().min(1).max(120),
    collegeName: z.string().max(160).optional(),
    contestId: z.string().min(1).max(128).optional(),
    submissionId: z.string().min(1).max(128).optional(),
    score: z.number().finite().min(0),
    scope: z.string().min(1).max(64).default('global'),
    timeframe: z.enum(['all', 'weekly', 'monthly']).default('all'),
  })
  .strict();
export type UpdateLeaderboardScoreInput = z.infer<
  typeof updateLeaderboardScoreSchema
>;
