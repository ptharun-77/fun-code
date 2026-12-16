import {
  AiMessageRole,
  AssessmentType,
  AssignmentStatus,
  ContestStatus,
  ProblemVisibility,
} from '@fun-code/contracts';
import { z } from 'zod';
import {
  isoDatetimeSchema,
  nonEmptyStringSchema,
  slugSchema,
} from './common.schema.js';

export const createAssignmentSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().max(5000).default(''),
    problemIds: z.array(nonEmptyStringSchema).min(1).max(100),
    batch: z.string().trim().min(1).max(64).optional(),
    dueAt: isoDatetimeSchema,
    status: z.nativeEnum(AssignmentStatus).default(AssignmentStatus.DRAFT),
  })
  .strict();

export const updateAssignmentSchema = z
  .object({
    title: z.string().trim().min(3).max(160).optional(),
    description: z.string().trim().max(5000).optional(),
    problemIds: z.array(nonEmptyStringSchema).min(1).max(100).optional(),
    batch: z.string().trim().min(1).max(64).optional(),
    dueAt: isoDatetimeSchema.optional(),
    status: z.nativeEnum(AssignmentStatus).optional(),
  })
  .strict();

export const createAssessmentSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().max(5000).default(''),
    type: z.nativeEnum(AssessmentType),
    problemIds: z.array(nonEmptyStringSchema).min(1).max(100),
    durationMinutes: z.number().int().min(5).max(480),
    startsAt: isoDatetimeSchema,
    endsAt: isoDatetimeSchema,
    proctored: z.boolean().default(false),
    status: z.nativeEnum(AssignmentStatus).default(AssignmentStatus.DRAFT),
  })
  .strict();

export const updateAssessmentSchema = z
  .object({
    title: z.string().trim().min(3).max(160).optional(),
    description: z.string().trim().max(5000).optional(),
    type: z.nativeEnum(AssessmentType).optional(),
    problemIds: z.array(nonEmptyStringSchema).min(1).max(100).optional(),
    durationMinutes: z.number().int().min(5).max(480).optional(),
    startsAt: isoDatetimeSchema.optional(),
    endsAt: isoDatetimeSchema.optional(),
    proctored: z.boolean().optional(),
    status: z.nativeEnum(AssignmentStatus).optional(),
  })
  .strict();

export const createContestSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    slug: slugSchema,
    description: z.string().trim().max(5000).default(''),
    problemIds: z.array(nonEmptyStringSchema).min(1).max(50),
    startsAt: isoDatetimeSchema,
    endsAt: isoDatetimeSchema,
    status: z.nativeEnum(ContestStatus).default(ContestStatus.UPCOMING),
    isRated: z.boolean().default(false),
    visibility: z.nativeEnum(ProblemVisibility).default(ProblemVisibility.TENANT),
  })
  .strict();

export const updateContestSchema = z
  .object({
    title: z.string().trim().min(3).max(160).optional(),
    description: z.string().trim().max(5000).optional(),
    problemIds: z.array(nonEmptyStringSchema).min(1).max(50).optional(),
    startsAt: isoDatetimeSchema.optional(),
    endsAt: isoDatetimeSchema.optional(),
    status: z.nativeEnum(ContestStatus).optional(),
    isRated: z.boolean().optional(),
    visibility: z.nativeEnum(ProblemVisibility).optional(),
  })
  .strict();

export const createAiSessionSchema = z
  .object({
    problemId: nonEmptyStringSchema.optional(),
    submissionId: nonEmptyStringSchema.optional(),
    title: z.string().trim().min(1).max(160),
    model: nonEmptyStringSchema.default('gemini-2.0-flash'),
  })
  .strict();

export const createAiMessageSchema = z
  .object({
    sessionId: nonEmptyStringSchema,
    role: z.nativeEnum(AiMessageRole),
    content: z.string().trim().min(1).max(16000),
    tokenCount: z.number().int().nonnegative().optional(),
  })
  .strict();

export const createCertificateSchema = z
  .object({
    userId: nonEmptyStringSchema,
    recipientName: z.string().trim().min(2).max(160),
    title: z.string().trim().min(3).max(200),
    verificationCode: z.string().trim().min(6).max(64),
    isPublic: z.boolean().default(true),
    issuedAt: isoDatetimeSchema,
    expiresAt: isoDatetimeSchema.optional(),
    storageKey: nonEmptyStringSchema.optional(),
  })
  .strict();

export const revokeCertificateSchema = z
  .object({
    revokedAt: isoDatetimeSchema,
  })
  .strict();

export type CreateAssignmentInput = z.infer<typeof createAssignmentSchema>;
export type UpdateAssignmentInput = z.infer<typeof updateAssignmentSchema>;
export type CreateAssessmentInput = z.infer<typeof createAssessmentSchema>;
export type UpdateAssessmentInput = z.infer<typeof updateAssessmentSchema>;
export type CreateContestInput = z.infer<typeof createContestSchema>;
export type UpdateContestInput = z.infer<typeof updateContestSchema>;
export type CreateAiSessionInput = z.infer<typeof createAiSessionSchema>;
export type CreateAiMessageInput = z.infer<typeof createAiMessageSchema>;
export type CreateCertificateInput = z.infer<typeof createCertificateSchema>;
export type RevokeCertificateInput = z.infer<typeof revokeCertificateSchema>;
