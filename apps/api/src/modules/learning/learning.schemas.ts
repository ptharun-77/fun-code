import { z } from 'zod';

export const courseLessonSchema = z.object({
  lessonId: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  description: z.string().max(1_000).optional(),
  videoUrl: z.string().url().optional(),
  noteUrl: z.string().url().optional(),
  mappedProblemIds: z.array(z.string().min(1).max(128)).default([]),
  durationMinutes: z.number().int().min(1).max(600).optional(),
});
export type CourseLesson = z.infer<typeof courseLessonSchema>;

export const courseModuleSchema = z.object({
  moduleId: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  lessons: z.array(courseLessonSchema).min(1),
});
export type CourseModule = z.infer<typeof courseModuleSchema>;

export const createCourseSchema = z
  .object({
    title: z.string().min(1).max(200),
    slug: z.string().min(1).max(120),
    category: z.string().min(1).max(80).default('DSA Foundations'),
    description: z.string().min(1).max(2_000),
    scope: z.enum(['GLOBAL', 'TENANT']).default('TENANT'),
    prerequisites: z.array(z.string().min(1).max(128)).default([]),
    modules: z.array(courseModuleSchema).min(1),
    version: z.number().int().min(1).default(1),
  })
  .strict();
export type CreateCourseInput = z.infer<typeof createCourseSchema>;
