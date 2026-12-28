import { z } from 'zod';

export const CERTIFICATE_PLACEHOLDERS = [
  '{{STUDENT_NAME}}',
  '{{COLLEGE_NAME}}',
  '{{COURSE_NAME}}',
  '{{SCORE}}',
  '{{GRADE}}',
  '{{DATE}}',
  '{{CERT_ID}}',
  '{{VERIFICATION_URL}}',
] as const;

export const certificateTemplateSchema = z
  .object({
    name: z.string().min(1).max(160),
    heading: z.string().min(1).max(160).default('Certificate of Achievement'),
    bodyText: z
      .string()
      .min(1)
      .max(1_000)
      .default(
        'This certifies that {{STUDENT_NAME}} of {{COLLEGE_NAME}} has successfully completed {{COURSE_NAME}} with a score of {{SCORE}} ({{GRADE}}).',
      ),
    issuer: z.string().min(1).max(160).default('FUN CODE'),
    signatureLabel: z.string().min(1).max(120).default('Program Director'),
    primaryColor: z.string().min(4).max(32).default('#6C5CE7'),
    accentColor: z.string().min(4).max(32).default('#EFEBFD'),
    enabledPlaceholders: z
      .array(z.string().min(1))
      .default([...CERTIFICATE_PLACEHOLDERS]),
    layout: z.enum(['CLASSIC_A4_LANDSCAPE', 'MODERN_A4_LANDSCAPE']).default('CLASSIC_A4_LANDSCAPE'),
  })
  .strict();
export type CertificateTemplateInput = z.infer<typeof certificateTemplateSchema>;

export const updateCertificateTemplateSchema = certificateTemplateSchema
  .partial()
  .strict();
export type UpdateCertificateTemplateInput = z.infer<
  typeof updateCertificateTemplateSchema
>;

export const generateCertificateSchema = z
  .object({
    templateId: z.string().min(1).max(128).optional(),
    userId: z.string().min(1).max(128),
    studentName: z.string().min(1).max(160),
    collegeName: z.string().min(1).max(160),
    courseName: z.string().min(1).max(200),
    score: z.string().max(40).optional(),
    grade: z.string().max(40).optional(),
    expiresAt: z.string().max(64).optional(),
  })
  .strict();
export type GenerateCertificateInput = z.infer<typeof generateCertificateSchema>;

export const revokeCertificateSchema = z
  .object({
    reason: z.string().min(5).max(500),
  })
  .strict();
export type RevokeCertificateInput = z.infer<typeof revokeCertificateSchema>;
