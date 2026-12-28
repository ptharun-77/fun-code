import { z } from 'zod';

export const assignmentAiPolicySchema = z.enum([
  'DISABLED',
  'GUIDED',
  'DEBUG_ONLY',
  'FULL',
]);
export type AssignmentAiPolicy = z.infer<typeof assignmentAiPolicySchema>;

export const createAssignmentSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(2_000).optional(),
    problemRefs: z.array(z.string().min(1).max(128)).min(1),
    targetCohortId: z.string().min(1).max(128),
    startAt: z.string().min(1).max(64),
    dueAt: z.string().min(1).max(64),
    gracePeriodMinutes: z.number().int().min(0).max(10_080).default(0),
    latePolicy: z.enum(['BLOCK', 'ALLOW_FLAGGED', 'PENALTY']).default('ALLOW_FLAGGED'),
    allowedLanguages: z.array(z.string().min(1).max(40)).min(1),
    aiPolicy: assignmentAiPolicySchema.default('GUIDED'),
  })
  .strict();
export type CreateAssignmentInput = z.infer<typeof createAssignmentSchema>;

export const extendAssignmentSchema = z
  .object({
    newDueAt: z.string().min(1).max(64),
    reason: z.string().min(5).max(500),
  })
  .strict();
export type ExtendAssignmentInput = z.infer<typeof extendAssignmentSchema>;

export const questionTypeSchema = z.enum([
  'CODING',
  'MCQ',
  'SQL',
  'OUTPUT_PREDICTION',
  'DEBUGGING',
  'SHORT_ANSWER',
]);
export type QuestionType = z.infer<typeof questionTypeSchema>;

export const assessmentQuestionSchema = z.object({
  questionId: z.string().min(1).max(128),
  type: questionTypeSchema,
  prompt: z.string().min(1).max(4_000),
  points: z.number().min(0).max(100).default(1),
  options: z.array(z.string()).optional(),
  correctOptionIndex: z.number().int().min(0).optional(),
  expectedAnswer: z.string().optional(),
  problemId: z.string().optional(),
});
export type AssessmentQuestion = z.infer<typeof assessmentQuestionSchema>;

export const createAssessmentSchema = z
  .object({
    title: z.string().min(1).max(200),
    durationMinutes: z.number().int().min(1).max(360),
    aiPolicy: assignmentAiPolicySchema.default('DISABLED'),
    integritySignalsEnabled: z.array(z.string()).default(['PASTE', 'RAPID_INSERT']),
    version: z.number().int().min(1).default(1),
    questions: z.array(assessmentQuestionSchema).min(1),
  })
  .strict();
export type CreateAssessmentInput = z.infer<typeof createAssessmentSchema>;

export const autosaveAttemptSchema = z
  .object({
    answers: z.record(z.string(), z.unknown()),
  })
  .strict();
export type AutosaveAttemptInput = z.infer<typeof autosaveAttemptSchema>;

export const integrityDecisionSchema = z
  .object({
    decision: z.enum([
      'NO_ACTION',
      'COACHING',
      'REQUEST_EXPLANATION',
      'FORMAL_REVIEW',
    ]),
    reason: z.string().min(5).max(500),
  })
  .strict();
export type IntegrityDecisionInput = z.infer<typeof integrityDecisionSchema>;
