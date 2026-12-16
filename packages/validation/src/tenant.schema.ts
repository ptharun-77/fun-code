import { Role, TenantStatus } from '@fun-code/contracts';
import { z } from 'zod';
import { slugSchema } from './common.schema.js';

export const createTenantSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    slug: slugSchema,
    domain: z.string().trim().min(3).max(255).optional(),
    logoUrl: z.string().url().optional(),
    plan: z.string().trim().min(1).max(64).default('spark-free'),
    settings: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export const updateTenantSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    status: z.nativeEnum(TenantStatus).optional(),
    domain: z.string().trim().min(3).max(255).optional(),
    logoUrl: z.string().url().optional(),
    plan: z.string().trim().min(1).max(64).optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const updateTenantStatusSchema = z
  .object({
    status: z.nativeEnum(TenantStatus),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export const createTenantInvitationSchema = z
  .object({
    email: z.string().trim().email(),
    role: z.nativeEnum(Role),
    department: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type CreateTenantInput = z.infer<typeof createTenantSchema>;
export type UpdateTenantInput = z.infer<typeof updateTenantSchema>;
export type UpdateTenantStatusInput = z.infer<typeof updateTenantStatusSchema>;
export type CreateTenantInvitationInput = z.infer<
  typeof createTenantInvitationSchema
>;
