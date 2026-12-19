import { Verdict } from '@fun-code/contracts';
import { analyticsAggregateJobSchema } from '@fun-code/validation';
import * as admin from 'firebase-admin';

export interface AnalyticsAggregateResult {
  snapshotId: string;
  tenantId: string;
  periodKey: string;
  granularity: 'daily' | 'monthly';
  totalSubmissions: number;
  acceptedCount: number;
  passRate: number;
  activeLearnerCount: number;
  verdictBreakdown: Record<Verdict, number>;
  deduplicated: boolean;
}

function createEmptyVerdictBreakdown(): Record<Verdict, number> {
  return {
    [Verdict.ACCEPTED]: 0,
    [Verdict.WRONG_ANSWER]: 0,
    [Verdict.COMPILE_ERROR]: 0,
    [Verdict.RUNTIME_ERROR]: 0,
    [Verdict.TLE]: 0,
    [Verdict.MLE]: 0,
    [Verdict.OUTPUT_LIMIT]: 0,
    [Verdict.SYSTEM_ERROR]: 0,
    [Verdict.CANCELLED]: 0,
  };
}

function isVerdictValue(value: unknown): value is Verdict {
  return (
    typeof value === 'string' &&
    (Object.values(Verdict) as string[]).includes(value)
  );
}

function hasToDateMethod(value: object): value is { toDate: () => unknown } {
  return 'toDate' in value && typeof value.toDate === 'function';
}

/**
 * Normalizes ISO strings, JavaScript Date objects, and Firestore Timestamp-like
 * objects (`toDate()`) into UTC ISO-8601 strings; returns `null` for missing
 * or invalid date values.
 */
export function normalizeIsoDate(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  if (typeof value === 'object' && value !== null && hasToDateMethod(value)) {
    try {
      const converted = value.toDate();
      if (converted instanceof Date && !Number.isNaN(converted.getTime())) {
        return converted.toISOString();
      }
    } catch {
      return null;
    }
  }

  return null;
}

export async function processAnalyticsAggregateJob(
  rawPayload: unknown,
  deps: { db: admin.firestore.Firestore },
): Promise<AnalyticsAggregateResult> {
  const payload = analyticsAggregateJobSchema.parse(rawPayload);
  const snapshotId = `${payload.tenantId}_${payload.granularity}_${payload.periodKey}`;
  const snapshotRef = deps.db.collection('analyticsSnapshots').doc(snapshotId);

  const existingSnap = await snapshotRef.get();
  if (existingSnap.exists) {
    const data: Record<string, unknown> = existingSnap.data() ?? {};
    if (data['idempotencyKey'] === payload.idempotencyKey) {
      return {
        snapshotId,
        tenantId: payload.tenantId,
        periodKey: payload.periodKey,
        granularity: payload.granularity,
        totalSubmissions: Number(data['totalSubmissions'] ?? 0),
        acceptedCount: Number(data['acceptedCount'] ?? 0),
        passRate: Number(data['passRate'] ?? 0),
        activeLearnerCount: Number(data['activeLearnerCount'] ?? 0),
        verdictBreakdown:
          (data['verdictBreakdown'] as Record<Verdict, number> | undefined) ??
          createEmptyVerdictBreakdown(),
        deduplicated: true,
      };
    }
  }

  const submissionsSnap = await deps.db
    .collection('submissions')
    .where('tenantId', '==', payload.tenantId)
    .get();

  const verdictBreakdown = createEmptyVerdictBreakdown();
  const activeLearners = new Set<string>();
  let totalSubmissions = 0;

  for (const docSnap of submissionsSnap.docs) {
    const data = docSnap.data() as Record<string, unknown>;
    const normalizedDate =
      normalizeIsoDate(data['queuedAt']) ?? normalizeIsoDate(data['createdAt']);

    if (!normalizedDate || !normalizedDate.startsWith(payload.periodKey)) {
      continue;
    }

    totalSubmissions += 1;

    if (typeof data['userId'] === 'string' && data['userId'].trim()) {
      activeLearners.add(data['userId']);
    }

    if (isVerdictValue(data['verdict'])) {
      verdictBreakdown[data['verdict']] += 1;
    }
  }

  const acceptedCount = verdictBreakdown[Verdict.ACCEPTED];
  const passRate =
    totalSubmissions > 0
      ? Math.round((acceptedCount / totalSubmissions) * 10000) / 100
      : 0;

  const result: AnalyticsAggregateResult = {
    snapshotId,
    tenantId: payload.tenantId,
    periodKey: payload.periodKey,
    granularity: payload.granularity,
    totalSubmissions,
    acceptedCount,
    passRate,
    activeLearnerCount: activeLearners.size,
    verdictBreakdown,
    deduplicated: false,
  };

  const serverTs = admin.firestore.FieldValue.serverTimestamp();
  await deps.db.runTransaction(async (tx) => {
    const snap = await tx.get(snapshotRef);
    const prev: Record<string, unknown> = snap.data() ?? {};
    if (snap.exists && prev['idempotencyKey'] === payload.idempotencyKey) {
      result.deduplicated = true;
      return;
    }

    const createdAtValue: unknown = snap.exists
      ? (prev['createdAt'] ?? serverTs)
      : serverTs;

    tx.set(snapshotRef, {
      ...result,
      id: snapshotId,
      idempotencyKey: payload.idempotencyKey,
      generatedAt: new Date().toISOString(),
      createdAt: createdAtValue,
      updatedAt: serverTs,
    });
  });

  return result;
}
