import {
  type MentorInterventionRecord,
  type MentorOverviewResponse,
  type SkillNode,
  type SkillRecommendation,
  type Student360Snapshot,
  type UserSkillSnapshot,
} from '@fun-code/contracts';
import type { User as FirebaseUser } from 'firebase/auth';
import { apiRequestJson } from '../../lib/apiClient';

export interface Student360Response {
  tenantId: string;
  studentId: string;
  materialized: boolean;
  snapshot: Student360Snapshot;
  skills: UserSkillSnapshot[];
  recommendations: SkillRecommendation[];
}

export interface InterventionOverrideInput {
  action: 'PIN' | 'OVERRIDE' | 'DISMISS';
  reason: string;
  targetSkillId?: string;
  customTitle?: string;
  practiceSetTitle?: string;
  targetMastery?: number;
}

export async function fetchMentorOverview(
  tenantId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<MentorOverviewResponse> {
  return apiRequestJson<MentorOverviewResponse>(
    '/api/v1/analytics/mentor/overview',
    { tenantId, firebaseUser },
  );
}

export async function fetchStudent360(
  tenantId: string,
  studentId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<Student360Response> {
  return apiRequestJson<Student360Response>(
    `/api/v1/students/${encodeURIComponent(studentId)}/360`,
    { tenantId, firebaseUser },
  );
}

export async function fetchStudentInterventions(
  tenantId: string,
  studentId: string,
  firebaseUser?: FirebaseUser | null,
): Promise<MentorInterventionRecord[]> {
  return apiRequestJson<MentorInterventionRecord[]>(
    `/api/v1/intelligence/students/${encodeURIComponent(studentId)}/interventions`,
    { tenantId, firebaseUser },
  );
}

export async function fetchSkillGraph(
  firebaseUser?: FirebaseUser | null,
): Promise<SkillNode[]> {
  return apiRequestJson<SkillNode[]>('/api/v1/intelligence/skills', {
    firebaseUser,
  });
}

export async function submitRecommendationOverride(
  tenantId: string,
  studentId: string,
  skillId: string,
  input: InterventionOverrideInput,
  idempotencyKey: string,
  firebaseUser?: FirebaseUser | null,
): Promise<Record<string, unknown>> {
  return apiRequestJson<Record<string, unknown>>(
    `/api/v1/intelligence/students/${encodeURIComponent(studentId)}/recommendations/${encodeURIComponent(skillId)}/override`,
    {
      method: 'POST',
      body: input,
      tenantId,
      idempotencyKey,
      firebaseUser,
    },
  );
}
