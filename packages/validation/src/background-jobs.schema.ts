import { Role } from '@fun-code/contracts';
import { z } from 'zod';
import { isoDatetimeSchema, nonEmptyStringSchema } from './common.schema.js';

export const certificatePdfJobSchema = z
  .object({
    certificateId: nonEmptyStringSchema,
    tenantId: nonEmptyStringSchema,
    userId: nonEmptyStringSchema,
    recipientName: z.string().trim().min(1).max(160),
    title: z.string().trim().min(2).max(200),
    verificationCode: z.string().trim().min(6).max(64),
    issuedAt: isoDatetimeSchema,
    expiresAt: isoDatetimeSchema.optional(),
    forceRegenerate: z.boolean().optional(),
    correlationId: nonEmptyStringSchema,
    idempotencyKey: nonEmptyStringSchema,
  })
  .strict();

export const rosterImportCsvRowSchema = z
  .object({
    registerNo: z.string().trim().min(1).max(64).optional(),
    email: z.string().trim().email(),
    displayName: z.string().trim().min(1).max(160),
    role: z.nativeEnum(Role),
    department: z.string().trim().min(1).max(120).optional(),
    program: z.string().trim().min(1).max(120).optional(),
    academicYear: z.string().trim().min(1).max(64).optional(),
    campus: z.string().trim().min(1).max(120).optional(),
    batch: z.string().trim().min(1).max(64).optional(),
    section: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const rosterImportJobSchema = z
  .object({
    importId: nonEmptyStringSchema,
    tenantId: nonEmptyStringSchema,
    actorId: nonEmptyStringSchema,
    actorRole: z.nativeEnum(Role).optional(),
    csvContent: z.string().trim().min(1).max(5_242_880),
    fileName: z.string().trim().min(1).max(255).optional(),
    mimeType: z.string().trim().min(1).max(120).optional(),
    defaultRole: z.nativeEnum(Role).optional(),
    defaultBatchId: nonEmptyStringSchema.optional(),
    defaultSectionId: nonEmptyStringSchema.optional(),
    batchSize: z.number().int().min(1).max(500).optional(),
    activeUsersLimit: z.number().int().positive().optional(),
    sendInvitationEmails: z.boolean().default(true),
    correlationId: nonEmptyStringSchema,
    idempotencyKey: nonEmptyStringSchema,
  })
  .strict();

function isValidMonthlyPeriodKey(periodKey: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!match) {
    return false;
  }
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

function isValidDailyPeriodKey(periodKey: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(periodKey);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

export const analyticsAggregateJobSchema = z
  .object({
    tenantId: nonEmptyStringSchema,
    periodKey: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}(?:-\d{2})?$/, 'periodKey must be YYYY-MM or YYYY-MM-DD'),
    granularity: z.enum(['daily', 'monthly']),
    actorId: nonEmptyStringSchema.optional(),
    correlationId: nonEmptyStringSchema,
    idempotencyKey: nonEmptyStringSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.granularity === 'daily' &&
      !isValidDailyPeriodKey(value.periodKey)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['periodKey'],
        message:
          'periodKey must be a valid YYYY-MM-DD calendar date for daily granularity',
      });
    }
    if (
      value.granularity === 'monthly' &&
      !isValidMonthlyPeriodKey(value.periodKey)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['periodKey'],
        message:
          'periodKey must be a valid YYYY-MM month for monthly granularity',
      });
    }
  });

export const usageMeteringResourceSchema = z.enum([
  'submissions',
  'aiRequests',
  'storageBytes',
  'activeUsers',
  'computeSeconds',
]);

export const usageMeteringJobSchema = z
  .object({
    operation: z.enum(['threshold-alert', 'rollup-snapshot']),
    tenantId: nonEmptyStringSchema,
    periodKey: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/, 'periodKey must be YYYY-MM'),
    resourceType: usageMeteringResourceSchema.optional(),
    thresholdPercent: z.union([z.literal(70), z.literal(85), z.literal(100)]).optional(),
    currentValue: z.number().nonnegative().optional(),
    limitValue: z.number().nonnegative().optional(),
    correlationId: nonEmptyStringSchema,
    idempotencyKey: nonEmptyStringSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.operation === 'threshold-alert') {
      if (value.resourceType === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['resourceType'],
          message: 'resourceType is required for threshold-alert jobs',
        });
      }
      if (value.thresholdPercent === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['thresholdPercent'],
          message: 'thresholdPercent is required for threshold-alert jobs',
        });
      }
      if (value.currentValue === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['currentValue'],
          message: 'currentValue is required for threshold-alert jobs',
        });
      }
      if (value.limitValue === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['limitValue'],
          message: 'limitValue is required for threshold-alert jobs',
        });
      }
    }
  });

export const emailNotificationJobSchema = z
  .object({
    tenantId: nonEmptyStringSchema,
    to: z.array(z.string().trim().email()).min(1).max(100),
    subject: z.string().trim().min(1).max(200),
    text: z.string().trim().min(1).max(50_000),
    html: z.string().max(200_000).optional(),
    replyTo: z.string().trim().email().optional(),
    templateKey: z.string().trim().min(1).max(64).optional(),
    correlationId: nonEmptyStringSchema,
    idempotencyKey: nonEmptyStringSchema,
  })
  .strict();

export type CertificatePdfJobInput = z.infer<typeof certificatePdfJobSchema>;
export type RosterImportCsvRowInput = z.infer<typeof rosterImportCsvRowSchema>;
export type RosterImportJobInput = z.infer<typeof rosterImportJobSchema>;
export type AnalyticsAggregateJobInput = z.infer<
  typeof analyticsAggregateJobSchema
>;
export type UsageMeteringJobInput = z.infer<typeof usageMeteringJobSchema>;
export type EmailNotificationJobInput = z.infer<
  typeof emailNotificationJobSchema
>;
