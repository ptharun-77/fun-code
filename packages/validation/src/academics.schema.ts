import {
  AcademicEntityStatus,
  MentorAssignmentScope,
} from '@fun-code/contracts';
import { z } from 'zod';
import { isoDatetimeSchema, nonEmptyStringSchema } from './common.schema.js';

const academicCodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, 'Code must be alphanumeric with hyphens or underscores');

export const createCampusSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    code: academicCodeSchema,
    address: z.string().trim().max(500).optional(),
    status: z.nativeEnum(AcademicEntityStatus).default(AcademicEntityStatus.ACTIVE),
  })
  .strict();

export const updateCampusSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    code: academicCodeSchema.optional(),
    address: z.string().trim().max(500).optional(),
    status: z.nativeEnum(AcademicEntityStatus).optional(),
  })
  .strict();

export const createDepartmentSchema = z
  .object({
    campusId: nonEmptyStringSchema.optional(),
    name: z.string().trim().min(2).max(160),
    code: academicCodeSchema,
    status: z.nativeEnum(AcademicEntityStatus).default(AcademicEntityStatus.ACTIVE),
  })
  .strict();

export const updateDepartmentSchema = z
  .object({
    campusId: nonEmptyStringSchema.optional(),
    name: z.string().trim().min(2).max(160).optional(),
    code: academicCodeSchema.optional(),
    status: z.nativeEnum(AcademicEntityStatus).optional(),
  })
  .strict();

export const createProgramSchema = z
  .object({
    departmentId: nonEmptyStringSchema,
    name: z.string().trim().min(2).max(160),
    code: academicCodeSchema,
    durationYears: z.number().int().min(1).max(10).default(4),
    status: z.nativeEnum(AcademicEntityStatus).default(AcademicEntityStatus.ACTIVE),
  })
  .strict();

export const updateProgramSchema = z
  .object({
    departmentId: nonEmptyStringSchema.optional(),
    name: z.string().trim().min(2).max(160).optional(),
    code: academicCodeSchema.optional(),
    durationYears: z.number().int().min(1).max(10).optional(),
    status: z.nativeEnum(AcademicEntityStatus).optional(),
  })
  .strict();

export const createAcademicYearSchema = z
  .object({
    label: z.string().trim().min(4).max(40),
    startsAt: isoDatetimeSchema,
    endsAt: isoDatetimeSchema,
    isCurrent: z.boolean().default(false),
    status: z.nativeEnum(AcademicEntityStatus).default(AcademicEntityStatus.ACTIVE),
  })
  .strict()
  .refine((v) => new Date(v.endsAt).getTime() > new Date(v.startsAt).getTime(), {
    message: 'Academic year endsAt must be after startsAt',
    path: ['endsAt'],
  });

export const updateAcademicYearSchema = z
  .object({
    label: z.string().trim().min(4).max(40).optional(),
    startsAt: isoDatetimeSchema.optional(),
    endsAt: isoDatetimeSchema.optional(),
    isCurrent: z.boolean().optional(),
    status: z.nativeEnum(AcademicEntityStatus).optional(),
  })
  .strict();

export const createBatchSchema = z
  .object({
    programId: nonEmptyStringSchema,
    academicYearId: nonEmptyStringSchema.optional(),
    name: z.string().trim().min(2).max(120),
    graduationYear: z.number().int().min(2000).max(2100),
    status: z.nativeEnum(AcademicEntityStatus).default(AcademicEntityStatus.ACTIVE),
  })
  .strict();

export const updateBatchSchema = z
  .object({
    programId: nonEmptyStringSchema.optional(),
    academicYearId: nonEmptyStringSchema.optional(),
    name: z.string().trim().min(2).max(120).optional(),
    graduationYear: z.number().int().min(2000).max(2100).optional(),
    status: z.nativeEnum(AcademicEntityStatus).optional(),
  })
  .strict();

export const createSectionSchema = z
  .object({
    batchId: nonEmptyStringSchema,
    name: z.string().trim().min(1).max(80),
    capacity: z.number().int().min(1).max(1000).optional(),
    status: z.nativeEnum(AcademicEntityStatus).default(AcademicEntityStatus.ACTIVE),
  })
  .strict();

export const updateSectionSchema = z
  .object({
    batchId: nonEmptyStringSchema.optional(),
    name: z.string().trim().min(1).max(80).optional(),
    capacity: z.number().int().min(1).max(1000).optional(),
    status: z.nativeEnum(AcademicEntityStatus).optional(),
  })
  .strict();

export const studentTransferSchema = z
  .object({
    toBatchId: nonEmptyStringSchema,
    toSectionId: nonEmptyStringSchema.optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const createMentorAssignmentSchema = z
  .object({
    mentorUid: nonEmptyStringSchema,
    scopeType: z.nativeEnum(MentorAssignmentScope),
    targetId: nonEmptyStringSchema,
  })
  .strict();

export const listMentorAssignmentsQuerySchema = z
  .object({
    mentorUid: nonEmptyStringSchema.optional(),
    scopeType: z.nativeEnum(MentorAssignmentScope).optional(),
    targetId: nonEmptyStringSchema.optional(),
    activeOnly: z
      .preprocess((val) => val === true || val === 'true', z.boolean())
      .optional(),
  })
  .strict();

export const studentCsvImportBodySchema = z
  .object({
    csvContent: z.string().trim().min(1).max(5_242_880).optional(),
    fileName: z.string().trim().min(1).max(255).optional(),
    mimeType: z.string().trim().min(1).max(120).optional(),
    sendInvitationEmails: z
      .preprocess((v) => v === undefined ? true : v === true || v === 'true', z.boolean())
      .default(true),
    defaultBatchId: nonEmptyStringSchema.optional(),
    defaultSectionId: nonEmptyStringSchema.optional(),
    batchSize: z.coerce.number().int().min(1).max(500).optional(),
  })
  .strict();

export type CreateCampusInput = z.infer<typeof createCampusSchema>;
export type UpdateCampusInput = z.infer<typeof updateCampusSchema>;
export type CreateDepartmentInput = z.infer<typeof createDepartmentSchema>;
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentSchema>;
export type CreateProgramInput = z.infer<typeof createProgramSchema>;
export type UpdateProgramInput = z.infer<typeof updateProgramSchema>;
export type CreateAcademicYearInput = z.infer<typeof createAcademicYearSchema>;
export type UpdateAcademicYearInput = z.infer<typeof updateAcademicYearSchema>;
export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export type UpdateBatchInput = z.infer<typeof updateBatchSchema>;
export type CreateSectionInput = z.infer<typeof createSectionSchema>;
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;
export type StudentTransferInput = z.infer<typeof studentTransferSchema>;
export type CreateMentorAssignmentInput = z.infer<
  typeof createMentorAssignmentSchema
>;
export type ListMentorAssignmentsQueryInput = z.infer<
  typeof listMentorAssignmentsQuerySchema
>;
export type StudentCsvImportBodyInput = z.infer<
  typeof studentCsvImportBodySchema
>;
