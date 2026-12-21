import { z } from 'zod';

export const notificationPreferencesSchema = z
  .object({
    inAppEnabled: z.boolean().default(true),
    emailEnabled: z.boolean().default(false),
    contestUpdates: z.boolean().default(true),
    assignmentReminders: z.boolean().default(true),
    certificateIssued: z.boolean().default(true),
  })
  .strict();
export type NotificationPreferencesInput = z.infer<
  typeof notificationPreferencesSchema
>;

export const createNotificationSchema = z
  .object({
    userId: z.string().min(1).max(128),
    title: z.string().min(1).max(160),
    body: z.string().min(1).max(600),
    category: z
      .enum(['CONTEST', 'ASSIGNMENT', 'CERTIFICATE', 'ACHIEVEMENT', 'ANNOUNCEMENT'])
      .default('ANNOUNCEMENT'),
    recipientEmail: z.string().email().optional(),
  })
  .strict();
export type CreateNotificationInput = z.infer<typeof createNotificationSchema>;
