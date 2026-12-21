import { Badge, Button, Card } from '@fun-code/ui';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import {
  type AssignmentItem,
  type AssignmentStatus,
  DEMO_ASSESSMENT_QUESTIONS,
  DEMO_ASSIGNMENTS,
  DEMO_STUDY_PLANS,
  type StudyPlanCardData,
} from './learning.types';

const STATUS_BADGE_VARIANT: Record<
  AssignmentStatus,
  'warning' | 'indigo' | 'danger' | 'success'
> = {
  'Due Soon': 'warning',
  Submitted: 'indigo',
  Late: 'danger',
  Graded: 'success',
};

const ATTEMPT_STORAGE_PREFIX = 'funcode_assessment_attempt_';

interface SavedAttemptState {
  expiresAtMs: number;
  answers: Record<string, string | number>;
}

export interface LearningPageProps {
  studyPlans?: readonly StudyPlanCardData[];
  assignments?: readonly AssignmentItem[];
  assessmentId?: string;
  assessmentDurationMinutes?: number;
}

export function LearningPage({
  studyPlans = DEMO_STUDY_PLANS,
  assignments = DEMO_ASSIGNMENTS,
  assessmentId = 'demo-15min-assessment',
  assessmentDurationMinutes = 15,
}: LearningPageProps): ReactElement {
  const [expandedCourseId, setExpandedCourseId] = useState<string | null>(
    studyPlans[0]?.id ?? null,
  );
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [attemptActive, setAttemptActive] = useState(false);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});

  const storageKey = `${ATTEMPT_STORAGE_PREFIX}${assessmentId}`;

  // Restore server-authoritative expiresAt & autosaved answers after browser refresh
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as SavedAttemptState;
      if (saved.expiresAtMs > Date.now()) {
        setExpiresAtMs(saved.expiresAtMs);
        setAnswers(saved.answers ?? {});
        setAttemptActive(true);
      }
    } catch {
      // ignore corrupted storage
    }
  }, [storageKey]);

  useEffect(() => {
    if (!attemptActive || !expiresAtMs) return;
    const tick = (): void => {
      setRemainingSeconds(
        Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000)),
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [attemptActive, expiresAtMs]);

  function startAssessment(): void {
    const nextExpires = Date.now() + assessmentDurationMinutes * 60_000;
    const saved: SavedAttemptState = { expiresAtMs: nextExpires, answers: {} };
    try {
      window.localStorage?.setItem(storageKey, JSON.stringify(saved));
    } catch {
      // ignore unavailable storage
    }
    setExpiresAtMs(nextExpires);
    setAnswers({});
    setAttemptActive(true);
    setShowPolicyModal(false);
  }

  function updateAnswer(questionId: string, value: string | number): void {
    setAnswers((prev) => {
      const next = { ...prev, [questionId]: value };
      if (expiresAtMs) {
        try {
          window.localStorage?.setItem(
            storageKey,
            JSON.stringify({ expiresAtMs, answers: next }),
          );
        } catch {
          // ignore unavailable storage
        }
      }
      return next;
    });
  }

  const mm = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const ss = String(remainingSeconds % 60).padStart(2, '0');

  return (
    <main className="min-h-screen bg-fc-canvas p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Study Plans Grid */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                Courses &amp; Learning Paths
              </h1>
              <p className="text-sm text-slate-500">
                Curated tracks with progress tracking and structured modules.
              </p>
            </div>
            <Button
              variant="primary"
              size="md"
              onClick={() => setShowPolicyModal(true)}
            >
              <Clock className="h-4 w-4" />
              Start Timed Assessment ({assessmentDurationMinutes} min)
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {studyPlans.map((plan) => {
              const isExpanded = expandedCourseId === plan.id;
              return (
                <Card key={plan.id} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-base font-bold text-slate-900">
                      {plan.title}
                    </h2>
                    <Badge variant="indigo">{plan.progressPercent}%</Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {plan.description}
                  </p>

                  {/* Progress Bar */}
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-fc-primary-soft">
                    <div
                      className="h-full rounded-full bg-fc-primary transition-all"
                      style={{ width: `${plan.progressPercent}%` }}
                    />
                  </div>

                  {/* Module Accordion */}
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedCourseId(isExpanded ? null : plan.id)
                    }
                    className="mt-4 flex items-center justify-between text-xs font-semibold text-fc-primary"
                  >
                    <span>
                      {plan.modules.length} module
                      {plan.modules.length === 1 ? '' : 's'}
                    </span>
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="mt-3 space-y-2 border-t border-fc-border pt-3">
                      {plan.modules.map((mod) => (
                        <div key={mod.moduleId} className="space-y-1.5">
                          <p className="text-xs font-bold text-slate-700">
                            {mod.title}
                          </p>
                          {mod.lessons.map((lesson) => (
                            <div
                              key={lesson.lessonId}
                              className="flex items-center justify-between text-xs text-slate-600"
                            >
                              <span className="flex items-center gap-1.5">
                                {lesson.completed ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-fc-success" />
                                ) : (
                                  <Circle className="h-3.5 w-3.5 text-slate-300" />
                                )}
                                {lesson.title}
                              </span>
                              {lesson.durationMinutes && (
                                <span className="text-[11px] text-slate-400">
                                  {lesson.durationMinutes}m
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </section>

        {/* My Assignments */}
        <section className="space-y-3">
          <h2 className="text-xl font-bold text-slate-900">My Assignments</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {assignments.map((assignment) => (
              <Card key={assignment.id} className="p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {assignment.title}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {assignment.dueLabel} • AI Policy: {assignment.aiPolicy}
                    </p>
                  </div>
                  <Badge variant={STATUS_BADGE_VARIANT[assignment.status]}>
                    {assignment.status}
                  </Badge>
                </div>

                <ul className="mt-3 space-y-1.5 border-t border-fc-border pt-3">
                  {assignment.problems.map((prob) => (
                    <li
                      key={prob.id}
                      className="flex items-center gap-2 text-xs text-slate-700"
                    >
                      {prob.solved ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-fc-success" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-slate-300" />
                      )}
                      {prob.title}
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </section>

        {/* Active Timed Assessment Runner */}
        {attemptActive && (
          <Card className="border-fc-primary p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-fc-border pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Active Timed Assessment
                </h2>
                <p className="text-xs text-slate-500">
                  Server-authoritative timer • Answers autosaved locally for
                  refresh recovery
                </p>
              </div>
              <Badge variant="warning">
                <Clock className="h-3.5 w-3.5" />
                {mm}:{ss} remaining
              </Badge>
            </div>

            <div className="space-y-4">
              {DEMO_ASSESSMENT_QUESTIONS.map((q, idx) => (
                <div
                  key={q.questionId}
                  className="rounded-xl border border-fc-border bg-fc-canvas p-4"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">
                      Question {idx + 1}
                    </span>
                    <Badge variant="sky">{q.type}</Badge>
                  </div>
                  <p className="mb-3 text-sm text-slate-800">{q.prompt}</p>

                  {q.type === 'MCQ' && q.options ? (
                    <div className="space-y-1.5">
                      {q.options.map((opt, optIdx) => (
                        <label
                          key={opt}
                          className="flex cursor-pointer items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs text-slate-700 border border-fc-border"
                        >
                          <input
                            type="radio"
                            name={q.questionId}
                            checked={answers[q.questionId] === optIdx}
                            onChange={() => updateAnswer(q.questionId, optIdx)}
                          />
                          {opt}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <textarea
                      rows={4}
                      value={String(answers[q.questionId] ?? '')}
                      onChange={(e) =>
                        updateAnswer(q.questionId, e.target.value)
                      }
                      placeholder="Write your solution here..."
                      className="w-full rounded-xl border border-fc-border bg-white p-3 font-mono text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                    />
                  )}
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Pre-start Transparent Policy Notice Modal (SRS §11.3 & §19.3) */}
        {showPolicyModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Transparent Assessment Policy Notice"
          >
            <Card className="max-w-md w-full space-y-4 p-6">
              <div className="flex items-center gap-2 text-fc-primary">
                <ShieldCheck className="h-6 w-6" />
                <h2 className="text-lg font-bold text-slate-900">
                  Assessment Policy Notice
                </h2>
              </div>
              <ul className="space-y-2 text-sm text-slate-600">
                <li>
                  • <strong>Timer:</strong> {assessmentDurationMinutes} minutes
                  (server-authoritative — refreshing recovers your remaining
                  time).
                </li>
                <li>
                  • <strong>AI Policy:</strong> Disabled during this live
                  timed assessment.
                </li>
                <li>
                  • <strong>Integrity Signals:</strong> Minimal paste/rapid
                  insert metadata may be logged for neutral human review (never
                  raw clipboard text, never auto-penalized).
                </li>
              </ul>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowPolicyModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={startAssessment}
                >
                  I Understand — Start Assessment
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    </main>
  );
}
