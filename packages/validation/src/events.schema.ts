import { DifficultyLevel, Role, Verdict } from '@fun-code/contracts';
import { z } from 'zod';
import { isoDatetimeSchema, nonEmptyStringSchema } from './common.schema.js';

export const standardEventEnvelopeSchema = z
  .object({
    eventId: nonEmptyStringSchema,
    eventType: nonEmptyStringSchema,
    tenantId: nonEmptyStringSchema,
    actorId: nonEmptyStringSchema,
    resourceId: nonEmptyStringSchema,
    occurredAt: isoDatetimeSchema,
    schemaVersion: z.number().int().positive(),
    correlationId: nonEmptyStringSchema,
    idempotencyKey: nonEmptyStringSchema,
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();

export const createSkillSnapshotSchema = z
  .object({
    userId: nonEmptyStringSchema,
    capturedAt: isoDatetimeSchema,
    overallScore: z.number().min(0).max(100),
    topicScores: z.record(z.string(), z.number().min(0).max(100)),
    solvedByDifficulty: z.object({
      [DifficultyLevel.EASY]: z.number().int().nonnegative(),
      [DifficultyLevel.MEDIUM]: z.number().int().nonnegative(),
      [DifficultyLevel.HARD]: z.number().int().nonnegative(),
    }),
    recentVerdicts: z.record(z.nativeEnum(Verdict), z.number().int().nonnegative()),
  })
  .strict();

export const createActivityEventSchema = z
  .object({
    userId: nonEmptyStringSchema,
    eventType: nonEmptyStringSchema,
    resourceType: nonEmptyStringSchema,
    resourceId: nonEmptyStringSchema,
    metadata: z.record(z.string(), z.unknown()).default({}),
    occurredAt: isoDatetimeSchema,
  })
  .strict();

export const createGrowthEventSchema = z
  .object({
    userId: nonEmptyStringSchema,
    metric: nonEmptyStringSchema,
    delta: z.number(),
    newValue: z.number(),
    sourceEventId: nonEmptyStringSchema,
    occurredAt: isoDatetimeSchema,
  })
  .strict();

export const createAuditLogSchema = z
  .object({
    actorId: nonEmptyStringSchema,
    actorRole: z.nativeEnum(Role),
    action: nonEmptyStringSchema,
    targetType: nonEmptyStringSchema,
    targetId: nonEmptyStringSchema,
    ipAddress: z.string().trim().max(64).optional(),
    userAgent: z.string().trim().max(512).optional(),
    changes: z.record(z.string(), z.unknown()).optional(),
    occurredAt: isoDatetimeSchema,
  })
  .strict();

export const createUsageEventSchema = z
  .object({
    actorId: nonEmptyStringSchema.optional(),
    usageType: nonEmptyStringSchema,
    quantity: z.number().nonnegative(),
    unit: nonEmptyStringSchema,
    idempotencyKey: nonEmptyStringSchema,
    metadata: z.record(z.string(), z.unknown()).default({}),
    occurredAt: isoDatetimeSchema,
  })
  .strict();

export const auditLogQuerySchema = z
  .object({
    cursor: z.string().trim().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    tenantId: nonEmptyStringSchema.optional(),
  })
  .strict();

export type StandardEventEnvelopeInput = z.infer<
  typeof standardEventEnvelopeSchema
>;
export type CreateSkillSnapshotInput = z.infer<
  typeof createSkillSnapshotSchema
>;
export type CreateActivityEventInput = z.infer<
  typeof createActivityEventSchema
>;
export type CreateGrowthEventInput = z.infer<typeof createGrowthEventSchema>;
export type CreateAuditLogInput = z.infer<typeof createAuditLogSchema>;
export type CreateUsageEventInput = z.infer<typeof createUsageEventSchema>;
export type AuditLogQueryInput = z.infer<typeof auditLogQuerySchema>;
