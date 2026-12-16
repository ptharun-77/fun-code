import {
  AccountStatus,
  ProgrammingLanguage,
  Role,
} from '@fun-code/contracts';
import { z } from 'zod';
import { nonEmptyStringSchema } from './common.schema.js';

export const signInSchema = z
  .object({
    email: z.string().trim().email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
  })
  .strict();

export const createUserSchema = z
  .object({
    email: z.string().trim().email(),
    displayName: z.string().trim().min(2).max(120),
    avatarUrl: z.string().url().optional(),
    globalRole: z.nativeEnum(Role).optional(),
    defaultTenantId: nonEmptyStringSchema.optional(),
  })
  .strict();

export const updateUserSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    avatarUrl: z.string().url().optional(),
    status: z.nativeEnum(AccountStatus).optional(),
    globalRole: z.nativeEnum(Role).optional(),
    defaultTenantId: nonEmptyStringSchema.optional(),
  })
  .strict();

export const createMembershipSchema = z
  .object({
    userId: nonEmptyStringSchema,
    role: z.nativeEnum(Role),
    status: z.nativeEnum(AccountStatus).default(AccountStatus.INVITED),
    department: z.string().trim().min(1).max(120).optional(),
    invitedBy: nonEmptyStringSchema.optional(),
  })
  .strict();

export const updateMembershipSchema = z
  .object({
    role: z.nativeEnum(Role).optional(),
    status: z.nativeEnum(AccountStatus).optional(),
    department: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const upsertStudentProfileSchema = z
  .object({
    userId: nonEmptyStringSchema,
    rollNumber: z.string().trim().min(1).max(64).optional(),
    batch: z.string().trim().min(1).max(64).optional(),
    graduationYear: z.number().int().min(2000).max(2100).optional(),
    department: z.string().trim().min(1).max(120).optional(),
    bio: z.string().trim().max(500).optional(),
    preferredLanguage: z.nativeEnum(ProgrammingLanguage).optional(),
    skills: z.array(nonEmptyStringSchema).max(50).default([]),
  })
  .strict();

export const acceptInvitationSchema = z
  .object({
    tenantId: nonEmptyStringSchema,
  })
  .strict();

export type SignInInput = z.infer<typeof signInSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type CreateMembershipInput = z.infer<typeof createMembershipSchema>;
export type UpdateMembershipInput = z.infer<typeof updateMembershipSchema>;
export type UpsertStudentProfileInput = z.infer<
  typeof upsertStudentProfileSchema
>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
