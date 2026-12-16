import { z } from 'zod';

export const nonEmptyStringSchema = z.string().trim().min(1);
export const isoDatetimeSchema = z.string().datetime();
export const slugSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase kebab-case');

export const paginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const cursorPaginationQuerySchema = z
  .object({
    cursor: z.string().trim().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const idParamSchema = z
  .object({
    id: nonEmptyStringSchema,
  })
  .strict();

export type PaginationQueryInput = z.infer<typeof paginationQuerySchema>;
export type CursorPaginationQueryInput = z.infer<
  typeof cursorPaginationQuerySchema
>;
export type IdParamInput = z.infer<typeof idParamSchema>;
