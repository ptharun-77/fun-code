import { z } from 'zod';

export const AI_TASK_MODES = [
  'PRACTICE',
  'ASSIGNMENT',
  'ASSESSMENT',
  'CONTEST',
  'INTERVIEW',
] as const;
export type AiTaskMode = (typeof AI_TASK_MODES)[number];
export const aiTaskModeSchema = z.enum(AI_TASK_MODES);

export const AI_POLICY_LEVELS = [
  'DISABLED',
  'GUIDED',
  'DEBUG_ONLY',
  'FULL',
] as const;
export type AiPolicyLevel = (typeof AI_POLICY_LEVELS)[number];
export const aiPolicyLevelSchema = z.enum(AI_POLICY_LEVELS);

export const AI_ACTION_TYPES = [
  'EXPLAIN_PROBLEM',
  'PROGRESSIVE_HINT',
  'SOCRATIC_COACH',
  'DEBUG_CODE',
  'EXPLAIN_CODE',
  'VISUALIZE',
  'COMPLEXITY_COACH',
  'COPY_PASTE_COACH',
  'REFLECTION_COACH',
] as const;
export type AiActionType = (typeof AI_ACTION_TYPES)[number];
export const aiActionTypeSchema = z.enum(AI_ACTION_TYPES);

export const SIGNAL_EVENT_TYPES = [
  'PASTE',
  'RAPID_INSERT',
  'RUN_NO_EDIT',
] as const;
export type SignalEventType = (typeof SIGNAL_EVENT_TYPES)[number];

export const SIGNAL_SIZE_BUCKETS = ['SMALL', 'MEDIUM', 'LARGE'] as const;
export type SignalSizeBucket = (typeof SIGNAL_SIZE_BUCKETS)[number];

/**
 * FR-AI-008: Schema-validated step-by-step algorithm visualization payload
 * (structured array/pointer/tree/graph/DP state data — never unverified images).
 */
export const visualizationStepPointerSchema = z.object({
  name: z.string().min(1).max(32),
  index: z.number().int().min(0),
  label: z.string().max(64).optional(),
});

export const visualizationStepSchema = z.object({
  stepNumber: z.number().int().min(1),
  description: z.string().min(1).max(500),
  array: z.array(z.union([z.number(), z.string(), z.boolean(), z.null()])).max(100).optional(),
  pointers: z.array(visualizationStepPointerSchema).max(12).optional(),
  highlights: z.array(z.number().int().min(0)).max(50).optional(),
  variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  treeNodes: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string(),
        parentId: z.string().nullable().optional(),
        highlighted: z.boolean().optional(),
      }),
    )
    .max(64)
    .optional(),
});

export const visualizationPayloadSchema = z.object({
  type: z.enum(['ARRAY_POINTERS', 'TREE', 'GRAPH', 'DP_TABLE', 'RECURSION']),
  title: z.string().min(1).max(120),
  steps: z.array(visualizationStepSchema).min(1).max(50),
});
export type VisualizationPayload = z.infer<typeof visualizationPayloadSchema>;

/**
 * Public-only problem context allowed into the AI Context Builder (FR-AI-002).
 * Forbidden keys (hidden tests, editorials, answer keys) are intentionally omitted
 * and stripped defensively in AiPolicyService.
 */
export const publicProblemContextSchema = z.object({
  problemId: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  statement: z.string().min(1).max(12_000),
  constraints: z.string().max(4_000).optional(),
  publicExamples: z
    .array(
      z.object({
        input: z.string().max(2_000),
        output: z.string().max(2_000),
        explanation: z.string().max(2_000).optional(),
      }),
    )
    .max(10)
    .optional(),
  language: z.string().max(40).optional(),
  studentCodeExcerpt: z.string().max(15_000).optional(),
  compilerFeedback: z.string().max(4_000).optional(),
});
export type PublicProblemContext = z.infer<typeof publicProblemContextSchema>;

export const createAiSessionSchema = z
  .object({
    problemId: z.string().min(1).max(128),
    taskMode: aiTaskModeSchema,
    assignmentId: z.string().min(1).max(128).optional(),
    assessmentId: z.string().min(1).max(128).optional(),
    contestId: z.string().min(1).max(128).optional(),
    title: z.string().min(1).max(200).optional(),
    contextRef: z.string().max(200).optional(),
  })
  .strict();
export type CreateAiSessionInput = z.infer<typeof createAiSessionSchema>;

export const sendAiMessageSchema = z
  .object({
    action: aiActionTypeSchema,
    message: z.string().min(1).max(4_000),
    problemContext: publicProblemContextSchema.optional(),
    requestedHintLevel: z.number().int().min(1).max(8).optional(),
  })
  .strict();
export type SendAiMessageInput = z.infer<typeof sendAiMessageSchema>;

export const aiMessageFeedbackSchema = z
  .object({
    helpful: z.boolean(),
    comment: z.string().max(500).optional(),
  })
  .strict();
export type AiMessageFeedbackInput = z.infer<typeof aiMessageFeedbackSchema>;

/**
 * Minimal Learning Signal Schema (FR-AI-009 & SRS §9.4).
 * `.strict()` rejects any request containing raw clipboard text or unexpected fields.
 * Assessment-related signals associate `assessmentId` and `attemptId` separately from `problemId`.
 */
export const learningSignalSchema = z
  .object({
    eventType: z.enum(SIGNAL_EVENT_TYPES),
    sizeBucket: z.enum(SIGNAL_SIZE_BUCKETS),
    problemId: z.string().min(1).max(128),
    assessmentId: z.string().min(1).max(128).optional(),
    attemptId: z.string().min(1).max(128).optional(),
    taskMode: aiTaskModeSchema,
    timestamp: z.string().datetime({ offset: true }).or(z.string().min(1).max(64)),
  })
  .strict();
export type LearningSignalInput = z.infer<typeof learningSignalSchema>;
