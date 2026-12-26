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
  autosaveAssessmentAttempt,
  type ServerAssessmentAttempt,
  startAssessmentAttempt,
  submitAssessmentAttempt,
} from './assessment.api';
import {
  type AssessmentRunnerQuestion,
  type AssignmentItem,
  type AssignmentStatus,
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

export interface LearningPageProps {
  studyPlans?: readonly StudyPlanCardData[];
  assignments?: readonly AssignmentItem[];
  assessmentId?: string;
  assessmentDurationMinutes?: number;
  assessmentQuestions?: readonly AssessmentRunnerQuestion[];
  tenantId?: string;
  accessToken?: string;
}

export function LearningPage({
  studyPlans = DEMO_STUDY_PLANS,
  assignments = DEMO_ASSIGNMENTS,
  assessmentId,
  assessmentDurationMinutes = 15,
  assessmentQuestions = [],
  tenantId,
  accessToken,
}: LearningPageProps): ReactElement {
  const [expandedCourseId, setExpandedCourseId] = useState<string | null>(
    studyPlans[0]?.id ?? null,
  );
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [attempt, setAttempt] = useState<ServerAssessmentAttempt | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [isStarting, setIsStarting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');
  const [assessmentError, setAssessmentError] = useState<string | null>(null);

  const hasBackendAuth = Boolean(accessToken && tenantId && assessmentId);
  const isDemoPlans = studyPlans === DEMO_STUDY_PLANS;

  // Countdown derives exclusively from server-returned `attempt.expiresAt`.
  useEffect(() => {
    if (!attempt || attempt.status !== 'IN_PROGRESS') return;
    const expiresMs = Date.parse(attempt.expiresAt);
    const tick = (): void => {
      setRemainingSeconds(
        Math.max(0, Math.floor((expiresMs - Date.now()) / 1000)),
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [attempt]);

  async function handleStartAssessment(): Promise<void> {
    if (!accessToken || !tenantId || !assessmentId) {
      setAssessmentError(
        'Sign in with a valid tenant and assessment ID to start a server-authoritative attempt.',
      );
      setShowPolicyModal(false);
      return;
    }

    setAssessmentError(null);
    setIsStarting(true);
    try {
      const res = await startAssessmentAttempt({
        assessmentId,
        accessToken,
        tenantId,
      });
      setAttempt(res.attempt);
      setAnswers({});
      setAutosaveStatus('idle');
      setShowPolicyModal(false);
    } catch (err) {
      setAssessmentError(
        err instanceof Error
          ? err.message
          : 'Unable to start timed assessment.',
      );
      setShowPolicyModal(false);
    } finally {
      setIsStarting(false);
    }
  }

  function triggerAutosave(nextAnswers: Record<string, string | number>): void {
    if (!attempt || !accessToken || !tenantId || attempt.status !== 'IN_PROGRESS') {
      return;
    }

    setAutosaveStatus('saving');
    setAssessmentError(null);
    void autosaveAssessmentAttempt({
      attemptId: attempt.id,
      answers: nextAnswers,
      accessToken,
      tenantId,
    })
      .then(() => {
        setAutosaveStatus('saved');
      })
      .catch((err: unknown) => {
        setAutosaveStatus('error');
        setAssessmentError(
          err instanceof Error ? err.message : 'Autosave failed.',
        );
      });
  }

  function handleAnswerChange(
    questionId: string,
    value: string | number,
  ): void {
    const next = { ...answers, [questionId]: value };
    setAnswers(next);
    triggerAutosave(next);
  }

  async function handleSubmitAssessment(): Promise<void> {
    if (!attempt || !accessToken || !tenantId) return;
    setIsSubmitting(true);
    setAssessmentError(null);
    try {
      const finalized = await submitAssessmentAttempt({
        attemptId: attempt.id,
        accessToken,
        tenantId,
      });
      setAttempt(finalized);
    } catch (err) {
      setAssessmentError(
        err instanceof Error ? err.message : 'Failed to submit assessment.',
      );
    } finally {
      setIsSubmitting(false);
    }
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
            <div className="flex items-center gap-2">
              {isDemoPlans && <Badge variant="warning">Demo Data</Badge>}
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  setShowPolicyModal(true);
                }}
              >
                <Clock className="h-4 w-4" />
                Start Timed Assessment ({assessmentDurationMinutes} min)
              </Button>
            </div>
          </div>

          {assessmentError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-fc-danger"
            >
              {assessmentError}
            </div>
          )}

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

                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-fc-primary-soft">
                    <div
                      className="h-full rounded-full bg-fc-primary transition-all"
                      style={{ width: `${plan.progressPercent}%` }}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setExpandedCourseId(isExpanded ? null : plan.id);
                    }}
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

        {/* Active / Submitted Timed Assessment Runner */}
        {attempt && (
          <Card className="border-fc-primary p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-fc-border pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {attempt.status === 'IN_PROGRESS'
                    ? 'Active Timed Assessment'
                    : `Assessment ${attempt.status}`}
                </h2>
                <p className="text-xs text-slate-500">
                  Attempt ID: {attempt.id} • Server expiry: {attempt.expiresAt}
                </p>
                <p className="text-[11px] text-slate-400">
                  Refresh-recovery limitation: reloading clears local view state
                  until GET /api/v1/assessment-attempts/:attemptId is added.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {autosaveStatus === 'saving' && (
                  <Badge variant="sky">Saving...</Badge>
                )}
                {autosaveStatus === 'saved' && (
                  <Badge variant="success">Autosaved</Badge>
                )}
                {autosaveStatus === 'error' && (
                  <>
                    <Badge variant="danger">Save Error</Badge>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        triggerAutosave(answers);
                      }}
                    >
                      Retry Save
                    </Button>
                  </>
                )}
                {attempt.status === 'IN_PROGRESS' && (
                  <Badge variant="warning">
                    <Clock className="h-3.5 w-3.5" />
                    {mm}:{ss} remaining
                  </Badge>
                )}
              </div>
            </div>

            {attempt.status !== 'IN_PROGRESS' ? (
              <div className="space-y-2 rounded-xl border border-fc-border bg-fc-canvas p-4 text-sm text-slate-700">
                <p>
                  <strong>Objective Score:</strong> {attempt.objectiveScore} /{' '}
                  {attempt.objectiveMaxScore}
                </p>
                <p>
                  <strong>Manual Rubric Review Queued:</strong>{' '}
                  {attempt.manualReviewQueued ? 'Yes' : 'No'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {assessmentQuestions.length === 0 ? (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
                    Assessment attempt started on server, but no question list
                    was provided to the runner yet.
                  </p>
                ) : (
                  assessmentQuestions.map((q, idx) => (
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
                              className="flex cursor-pointer items-center gap-2 rounded-lg border border-fc-border bg-white px-3 py-2 text-xs text-slate-700"
                            >
                              <input
                                type="radio"
                                name={q.questionId}
                                checked={answers[q.questionId] === optIdx}
                                onChange={() => {
                                  handleAnswerChange(q.questionId, optIdx);
                                }}
                              />
                              {opt}
                            </label>
                          ))}
                        </div>
                      ) : (
                        <textarea
                          rows={4}
                          value={String(answers[q.questionId] ?? '')}
                          onChange={(e) => {
                            handleAnswerChange(q.questionId, e.target.value);
                          }}
                          placeholder="Write your solution here..."
                          className="w-full rounded-xl border border-fc-border bg-white p-3 font-mono text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                        />
                      )}
                    </div>
                  ))
                )}

                <div className="flex justify-end pt-2">
                  <Button
                    variant="primary"
                    size="md"
                    disabled={isSubmitting}
                    onClick={() => {
                      void handleSubmitAssessment();
                    }}
                  >
                    {isSubmitting ? 'Submitting...' : 'Submit Assessment'}
                  </Button>
                </div>
              </div>
            )}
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
            <Card className="w-full max-w-md space-y-4 p-6">
              <div className="flex items-center gap-2 text-fc-primary">
                <ShieldCheck className="h-6 w-6" />
                <h2 className="text-lg font-bold text-slate-900">
                  Assessment Policy Notice
                </h2>
              </div>
              <ul className="space-y-2 text-sm text-slate-600">
                <li>
                  • <strong>Timer:</strong> {assessmentDurationMinutes} minutes
                  (server-authoritative — client clocks cannot extend it).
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
              {!hasBackendAuth && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Backend authentication and assessment ID are required to start
                  a live server-authoritative attempt.
                </p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setShowPolicyModal(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isStarting}
                  onClick={() => {
                    void handleStartAssessment();
                  }}
                >
                  {isStarting
                    ? 'Starting...'
                    : 'I Understand — Start Assessment'}
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    </main>
  );
}
