import {
  AccountStatus,
  type Submission,
  type SubmissionStatusEventPayload,
} from '@fun-code/contracts';
import { Button } from '@fun-code/ui';
import { BookOpen, Code2, Sparkles, X } from 'lucide-react';
import {
  type CSSProperties,
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../../components/layout';
import { useAuth } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { CodeEditorPane } from './CodeEditorPane';
import { ProblemStatementPane } from './ProblemStatementPane';
import { TestcaseResultPane } from './TestcaseResultPane';
import type {
  DraftSaveStatus,
  EditorThemeMode,
  RuntimeOption,
  SampleRunRequest,
  SampleRunResult,
  WorkspaceProblemBundle,
  WorkspaceTaskMode,
} from './types';
import { useLearningSignals } from './useLearningSignals';
import { useZazuSpeech } from './useZazuSpeech';
import {
  fetchWorkspaceRuntimes,
  fetchWorkspaceSubmissions,
  retryWorkspaceSubmission,
  submitWorkspaceCode,
} from './workspaceApi';
import { ZazuWorkspaceCompanion } from './ZazuWorkspaceCompanion';

export interface CodingWorkspacePageProps {
  problemBundle?: WorkspaceProblemBundle | null;
  taskMode?: WorkspaceTaskMode;
  contestId?: string;
  assignmentId?: string;
  assessmentId?: string;
  onRunSample?: (request: SampleRunRequest) => Promise<SampleRunResult>;
}

const MIN_SPLIT_PERCENT = 30;
const MAX_SPLIT_PERCENT = 65;
const MIN_EDITOR_HEIGHT_PERCENT = 48;
const MAX_EDITOR_HEIGHT_PERCENT = 76;

function getDraftStorageKey(
  tenantId: string,
  userId: string,
  problemId: string,
  languageId: string,
): string {
  return `fc:draft:${tenantId}:${userId}:${problemId}:${languageId}`;
}

function readLocalDraft(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function CodingWorkspaceContent({
  problemBundle = null,
  taskMode = 'PRACTICE',
  contestId,
  assignmentId,
  assessmentId,
  onRunSample,
}: CodingWorkspacePageProps): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const {
    subscribeToSubmission,
    unsubscribeFromSubmission,
    onSubmissionStatus,
    onSubmissionResult,
  } = useRealtime();

  const activeMembership = useMemo(
    () =>
      memberships.find((m) => m.status === AccountStatus.ACTIVE) ??
      memberships[0] ??
      null,
    [memberships],
  );
  const tenantId = activeMembership?.tenantId ?? '';
  const userId = user?.id ?? 'anonymous';
  const problemId = problemBundle?.problem.id ?? 'unassigned';
  const problemVersionId = problemBundle?.version.id ?? '';

  // Runtimes state (always populated from GET /api/v1/runtimes)
  const [runtimes, setRuntimes] = useState<RuntimeOption[]>([]);
  const [runtimesLoading, setRuntimesLoading] = useState(false);
  const [runtimesError, setRuntimesError] = useState<string | null>(null);
  const [selectedLanguageId, setSelectedLanguageId] = useState(() => {
    return (
      problemBundle?.version.supportedLanguages[0] ??
      Object.keys(problemBundle?.version.starterCodeByLanguage ?? {})[0] ??
      ''
    );
  });

  // Submissions state
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);

  // Editor & draft state
  const [code, setCode] = useState('');
  const [editorTheme, setEditorTheme] = useState<EditorThemeMode>('dark');
  const [fontSize, setFontSize] = useState(14);
  const [draftStatus, setDraftStatus] = useState<DraftSaveStatus>('idle');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobilePane, setMobilePane] = useState<'problem' | 'editor'>('editor');
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);

  // Resizable split-pane state
  const [splitPercent, setSplitPercent] = useState(44);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const draggingSplitRef = useRef(false);
  const [editorHeightPercent, setEditorHeightPercent] = useState(64);
  const rightPaneRef = useRef<HTMLDivElement>(null);
  const draggingEditorSplitRef = useRef(false);

  // Testcase & execution state
  const [bottomTab, setBottomTab] = useState<'testcase' | 'result'>('testcase');
  const [customInput, setCustomInput] = useState(
    problemBundle?.version.sampleTestCases[0]?.input ?? '',
  );
  const [activeSubmission, setActiveSubmission] = useState<Submission | null>(
    null,
  );
  const [sampleRunResult, setSampleRunResult] = useState<SampleRunResult | null>(
    null,
  );
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);

  // SRS §9.4 paste signal hook (length bucket only, zero clipboard access)
  const { showCoachingPrompt, recordPasteLength, dismissCoachingPrompt } =
    useLearningSignals({ problemId, taskMode });

  // Modular Web Speech TTS for Zazu
  const zazuSpeech = useZazuSpeech();

  const resolveStarterCode = useCallback(
    (langId: string): string => {
      const fromProblem =
        problemBundle?.version.starterCodeByLanguage[langId];
      if (fromProblem !== undefined) {
        return fromProblem;
      }
      const fromRuntime = runtimes.find(
        (r) => r.languageId === langId,
      )?.starterTemplate;
      return fromRuntime ?? '';
    },
    [problemBundle, runtimes],
  );

  // Load runtimes from GET /api/v1/runtimes
  useEffect(() => {
    if (!firebaseUser) {
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;

    const loadRuntimes = async (): Promise<void> => {
      setRuntimesLoading(true);
      setRuntimesError(null);
      try {
        const token = await firebaseUser.getIdToken();
        const items = await fetchWorkspaceRuntimes(token, controller.signal);
        if (cancelled) {
          return;
        }
        setRuntimes(items);
        if (items.length > 0) {
          setSelectedLanguageId((prev) =>
            prev && items.some((r) => r.languageId === prev)
              ? prev
              : (items[0]?.languageId ?? ''),
          );
        }
      } catch (err: unknown) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setRuntimesError(
          err instanceof Error
            ? err.message
            : 'Unable to load supported runtimes',
        );
      } finally {
        if (!cancelled) {
          setRuntimesLoading(false);
        }
      }
    };

    void loadRuntimes();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [firebaseUser]);

  // Load tenant-scoped submissions history
  const loadSubmissions = useCallback(async (): Promise<void> => {
    if (!firebaseUser || !tenantId || !problemBundle) {
      return;
    }
    setSubmissionsLoading(true);
    setSubmissionsError(null);
    try {
      const token = await firebaseUser.getIdToken();
      const items = await fetchWorkspaceSubmissions(
        token,
        tenantId,
        problemBundle.problem.id,
      );
      setSubmissions(items);
    } catch (err: unknown) {
      setSubmissionsError(
        err instanceof Error ? err.message : 'Failed to load submissions',
      );
    } finally {
      setSubmissionsLoading(false);
    }
  }, [firebaseUser, tenantId, problemBundle]);

  useEffect(() => {
    void loadSubmissions();
  }, [loadSubmissions]);

  // Restore local draft or starter code when problem or language changes
  useEffect(() => {
    if (!selectedLanguageId) {
      return;
    }
    const key = getDraftStorageKey(
      tenantId || 'default',
      userId,
      problemId,
      selectedLanguageId,
    );
    const saved = readLocalDraft(key);
    setCode(saved !== null ? saved : resolveStarterCode(selectedLanguageId));
    setDraftStatus(saved !== null ? 'saved' : 'idle');
  }, [tenantId, userId, problemId, selectedLanguageId, resolveStarterCode]);

  // 2-second debounced localStorage autosave
  const isFirstDraftEffect = useRef(true);
  useEffect(() => {
    if (isFirstDraftEffect.current) {
      isFirstDraftEffect.current = false;
      return undefined;
    }
    if (!selectedLanguageId) {
      return undefined;
    }

    setDraftStatus('saving');
    const timer = window.setTimeout(() => {
      try {
        const key = getDraftStorageKey(
          tenantId || 'default',
          userId,
          problemId,
          selectedLanguageId,
        );
        window.localStorage.setItem(key, code);
        setDraftStatus('saved');
      } catch {
        setDraftStatus('error');
      }
    }, 2000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [code, tenantId, userId, problemId, selectedLanguageId]);

  // Subscribe to realtime submission status/verdict updates
  const activeSubmissionId = activeSubmission?.id ?? null;
  useEffect(() => {
    if (!activeSubmissionId || !tenantId) {
      return undefined;
    }

    void subscribeToSubmission({
      tenantId,
      submissionId: activeSubmissionId,
    });

    const applyUpdate = (payload: SubmissionStatusEventPayload): void => {
      if (payload.submissionId !== activeSubmissionId) {
        return;
      }
      setActiveSubmission((prev) =>
        prev
          ? {
              ...prev,
              status: payload.status,
              verdict: payload.verdict ?? prev.verdict,
              executionTimeMs: payload.executionTimeMs ?? prev.executionTimeMs,
              memoryUsedKb: payload.memoryUsedKb ?? prev.memoryUsedKb,
              errorMessage: payload.errorMessage ?? prev.errorMessage,
              updatedAt: payload.updatedAt,
            }
          : prev,
      );
      setSubmissions((prev) =>
        prev.map((item) =>
          item.id === payload.submissionId
            ? {
                ...item,
                status: payload.status,
                verdict: payload.verdict ?? item.verdict,
                executionTimeMs:
                  payload.executionTimeMs ?? item.executionTimeMs,
                memoryUsedKb: payload.memoryUsedKb ?? item.memoryUsedKb,
                errorMessage: payload.errorMessage ?? item.errorMessage,
                updatedAt: payload.updatedAt,
              }
            : item,
        ),
      );
    };

    const offStatus = onSubmissionStatus(applyUpdate);
    const offResult = onSubmissionResult(applyUpdate);

    return () => {
      offStatus();
      offResult();
      void unsubscribeFromSubmission({
        tenantId,
        submissionId: activeSubmissionId,
      });
    };
  }, [
    activeSubmissionId,
    tenantId,
    subscribeToSubmission,
    unsubscribeFromSubmission,
    onSubmissionStatus,
    onSubmissionResult,
  ]);

  // Resizable split drag handlers
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent): void => {
      if (draggingSplitRef.current && splitContainerRef.current) {
        const rect = splitContainerRef.current.getBoundingClientRect();
        if (rect.width > 0) {
          const nextPercent = ((event.clientX - rect.left) / rect.width) * 100;
          setSplitPercent(
            Math.min(MAX_SPLIT_PERCENT, Math.max(MIN_SPLIT_PERCENT, nextPercent)),
          );
        }
      }

      if (draggingEditorSplitRef.current && rightPaneRef.current) {
        const rect = rightPaneRef.current.getBoundingClientRect();
        if (rect.height > 0) {
          const nextPercent = ((event.clientY - rect.top) / rect.height) * 100;
          setEditorHeightPercent(
            Math.min(
              MAX_EDITOR_HEIGHT_PERCENT,
              Math.max(MIN_EDITOR_HEIGHT_PERCENT, nextPercent),
            ),
          );
        }
      }
    };

    const handlePointerUp = (): void => {
      draggingSplitRef.current = false;
      draggingEditorSplitRef.current = false;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const handleResetStarterCode = useCallback(() => {
    if (!selectedLanguageId) {
      return;
    }
    const starter = resolveStarterCode(selectedLanguageId);
    setCode(starter);
    try {
      const key = getDraftStorageKey(
        tenantId || 'default',
        userId,
        problemId,
        selectedLanguageId,
      );
      window.localStorage.removeItem(key);
      setDraftStatus('idle');
    } catch {
      setDraftStatus('error');
    }
  }, [selectedLanguageId, resolveStarterCode, tenantId, userId, problemId]);

  const handleRun = useCallback(async () => {
    setBottomTab('result');
    setExecutionError(null);
    setActiveSubmission(null);
    setSampleRunResult(null);

    if (!onRunSample) {
      setExecutionError(
        'Sample run endpoint is not yet connected on the backend API. Use Submit when a problem version is loaded.',
      );
      return;
    }
    if (!problemBundle || !selectedLanguageId) {
      setExecutionError('Load a problem and select a runtime before running.');
      return;
    }

    setIsRunning(true);
    try {
      const result = await onRunSample({
        problemId: problemBundle.problem.id,
        problemVersionId: problemBundle.version.id,
        languageId: selectedLanguageId,
        sourceCode: code,
        stdin: customInput,
      });
      setSampleRunResult(result);
    } catch (err: unknown) {
      setExecutionError(
        err instanceof Error ? err.message : 'Sample execution failed.',
      );
    } finally {
      setIsRunning(false);
    }
  }, [onRunSample, problemBundle, selectedLanguageId, code, customInput]);

  const handleSubmit = useCallback(async () => {
    setBottomTab('result');
    setExecutionError(null);
    setSampleRunResult(null);

    if (!firebaseUser || !tenantId || !problemBundle || !selectedLanguageId) {
      setExecutionError(
        'An active tenant session, loaded problem version, and runtime are required to submit.',
      );
      return;
    }
    if (!code.trim()) {
      setExecutionError('Source code cannot be empty.');
      return;
    }

    setIsSubmitting(true);
    try {
      const token = await firebaseUser.getIdToken();
      const result = await submitWorkspaceCode(token, tenantId, {
        problemId: problemBundle.problem.id,
        problemVersionId,
        languageId: selectedLanguageId,
        sourceCode: code,
        ...(contestId ? { contestId } : {}),
        ...(assignmentId ? { assignmentId } : {}),
        ...(assessmentId ? { assessmentId } : {}),
      });
      setActiveSubmission(result.submission);
      setSubmissions((prev) => [result.submission, ...prev]);
    } catch (err: unknown) {
      setExecutionError(
        err instanceof Error ? err.message : 'Submission request failed.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [
    firebaseUser,
    tenantId,
    problemBundle,
    problemVersionId,
    selectedLanguageId,
    code,
    contestId,
    assignmentId,
    assessmentId,
  ]);

  const handleRetrySubmission = useCallback(
    async (submissionId: string) => {
      if (!firebaseUser || !tenantId) {
        return;
      }
      setIsRetrying(true);
      setExecutionError(null);
      try {
        const token = await firebaseUser.getIdToken();
        const result = await retryWorkspaceSubmission(
          token,
          tenantId,
          submissionId,
        );
        setActiveSubmission(result.submission);
      } catch (err: unknown) {
        setExecutionError(
          err instanceof Error ? err.message : 'Retry request failed.',
        );
      } finally {
        setIsRetrying(false);
      }
    },
    [firebaseUser, tenantId],
  );

  const canSubmit = Boolean(
    firebaseUser && tenantId && problemBundle && selectedLanguageId && code.trim(),
  );
  const canRun = Boolean(selectedLanguageId && code.trim());

  return (
    <div className="flex flex-col gap-3">
      {/* Mobile Pane Switcher */}
      {!isFullscreen ? (
        <div
          role="tablist"
          aria-label="Workspace view switcher"
          className="flex rounded-xl border border-fc-border bg-fc-card p-1 lg:hidden"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'problem'}
            onClick={() => {
              setMobilePane('problem');
            }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mobilePane === 'problem'
                ? 'bg-fc-primary text-white'
                : 'text-fc-ink-secondary'
            }`}
          >
            <BookOpen aria-hidden="true" className="h-3.5 w-3.5" />
            Problem
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'editor'}
            onClick={() => {
              setMobilePane('editor');
            }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
              mobilePane === 'editor'
                ? 'bg-fc-primary text-white'
                : 'text-fc-ink-secondary'
            }`}
          >
            <Code2 aria-hidden="true" className="h-3.5 w-3.5" />
            Editor &amp; Output
          </button>
        </div>
      ) : null}

      {/* Split IDE Container */}
      <div
        ref={splitContainerRef}
        className="flex min-h-0 flex-col gap-3 lg:h-[calc(100vh-7.5rem)] lg:min-h-[660px] lg:flex-row lg:gap-0"
      >
        {/* Left Problem Panel */}
        {!isFullscreen ? (
          <div
            style={
              {
                '--fc-split-width': `${splitPercent}%`,
              } as React.CSSProperties
            }
            className={`min-h-0 w-full shrink-0 lg:w-[var(--fc-split-width)] ${
              mobilePane === 'problem' ? 'flex flex-1 flex-col' : 'hidden lg:flex lg:flex-col'
            }`}
          >
            <ProblemStatementPane
              bundle={problemBundle}
              submissions={submissions}
              submissionsLoading={submissionsLoading}
              submissionsError={submissionsError}
              onRefreshSubmissions={() => {
                void loadSubmissions();
              }}
              onOpenAiCoach={() => {
                setAiDrawerOpen(true);
              }}
            />
          </div>
        ) : null}

        {/* Desktop Resizable Divider */}
        {!isFullscreen ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize problem and editor panels"
            aria-valuemin={MIN_SPLIT_PERCENT}
            aria-valuemax={MAX_SPLIT_PERCENT}
            aria-valuenow={Math.round(splitPercent)}
            tabIndex={0}
            onPointerDown={() => {
              draggingSplitRef.current = true;
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') {
                setSplitPercent((prev) => Math.max(MIN_SPLIT_PERCENT, prev - 3));
              } else if (event.key === 'ArrowRight') {
                setSplitPercent((prev) => Math.min(MAX_SPLIT_PERCENT, prev + 3));
              }
            }}
            className="hidden w-3 shrink-0 cursor-col-resize items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/50 lg:flex"
          >
            <span className="h-12 w-1 rounded-full bg-fc-border transition-colors hover:bg-fc-primary" />
          </div>
        ) : null}

        {/* Right Editor + Testcase/Result Stack */}
        <div
          ref={rightPaneRef}
          style={
            {
              '--fc-editor-height': `${editorHeightPercent}%`,
            } as CSSProperties
          }
          className={`min-h-0 min-w-0 flex-1 flex-col gap-3 lg:gap-0 ${
            mobilePane === 'editor' || isFullscreen ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex min-h-[360px] flex-col lg:h-[var(--fc-editor-height)] lg:shrink-0">
            <CodeEditorPane
              code={code}
              onCodeChange={setCode}
              runtimes={runtimes}
              fallbackLanguages={problemBundle?.version.supportedLanguages ?? []}
              runtimesLoading={runtimesLoading}
              runtimesError={runtimesError}
              selectedLanguageId={selectedLanguageId}
              onLanguageChange={setSelectedLanguageId}
              editorTheme={editorTheme}
              onToggleTheme={() => {
                setEditorTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
              }}
              fontSize={fontSize}
              onFontSizeChange={setFontSize}
              onResetStarterCode={handleResetStarterCode}
              draftStatus={draftStatus}
              isFullscreen={isFullscreen}
              onToggleFullscreen={() => {
                setIsFullscreen((prev) => !prev);
              }}
              onRun={() => {
                void handleRun();
              }}
              onSubmit={() => {
                void handleSubmit();
              }}
              isRunning={isRunning}
              isSubmitting={isSubmitting}
              canSubmit={canSubmit}
              canRun={canRun}
              onPasteLength={recordPasteLength}
              showPasteCoaching={showCoachingPrompt}
              onDismissPasteCoaching={dismissCoachingPrompt}
              onOpenAiCoach={() => {
                setAiDrawerOpen(true);
              }}
            />
          </div>

          {/* Horizontal Resizer Handle */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize code editor and testcase panels"
            aria-valuemin={MIN_EDITOR_HEIGHT_PERCENT}
            aria-valuemax={MAX_EDITOR_HEIGHT_PERCENT}
            aria-valuenow={Math.round(editorHeightPercent)}
            tabIndex={0}
            onPointerDown={() => {
              draggingEditorSplitRef.current = true;
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setEditorHeightPercent((prev) =>
                  Math.max(MIN_EDITOR_HEIGHT_PERCENT, prev - 3),
                );
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                setEditorHeightPercent((prev) =>
                  Math.min(MAX_EDITOR_HEIGHT_PERCENT, prev + 3),
                );
              }
            }}
            className="hidden h-3 shrink-0 cursor-row-resize items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/50 lg:flex"
          >
            <span className="h-1 w-12 rounded-full bg-fc-border transition-colors hover:bg-fc-primary" />
          </div>

          <div className="flex min-h-0 flex-1 flex-col">
            <TestcaseResultPane
              sampleTestCases={problemBundle?.version.sampleTestCases ?? []}
              customInput={customInput}
              onCustomInputChange={setCustomInput}
              activeTab={bottomTab}
              onTabChange={setBottomTab}
              activeSubmission={activeSubmission}
              sampleRunResult={sampleRunResult}
              executionError={executionError}
              onRetrySubmission={(submissionId) => {
                void handleRetrySubmission(submissionId);
              }}
              isRetrying={isRetrying}
            />
          </div>
        </div>
      </div>

      {/* Interactive Voice-Enabled Zazu Companion (non-obstructive dock) */}
      <ZazuWorkspaceCompanion
        problemBundle={problemBundle}
        activeSubmission={activeSubmission}
        sampleRunResult={sampleRunResult}
        executionError={executionError}
        voiceControls={{
          isSpeaking: zazuSpeech.isSpeaking,
          isMuted: zazuSpeech.isMuted,
          speechSupported: zazuSpeech.speechSupported,
          onToggleMute: zazuSpeech.toggleMute,
          onReplay: zazuSpeech.replay,
          onStop: zazuSpeech.stop,
        }}
        onSpeak={zazuSpeech.speak}
        onOpenAiCoach={() => {
          setAiDrawerOpen(true);
        }}
      />

      {/* Lightweight AI Coach Quick-Drawer Notice (honest handoff to /ai-mentor) */}
      {aiDrawerOpen ? (
        <aside
          aria-label="AI Coach drawer"
          className="fixed bottom-4 right-4 z-40 w-[min(92vw,360px)] rounded-2xl border-2 border-[#6B4FD1] bg-[#140E2C] p-4 text-white shadow-fc-elevated"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-display text-sm font-bold">
              <Sparkles aria-hidden="true" className="h-4 w-4 text-fuchsia-300" />
              Socratic AI Coach
            </div>
            <button
              type="button"
              onClick={() => {
                setAiDrawerOpen(false);
              }}
              aria-label="Close AI Coach drawer"
              className="rounded-lg p-1 text-violet-200 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-violet-100/85">
            The dedicated AI Coach API module is still under development on the
            backend. You can continue to the AI Mentor page when available.
          </p>
          <div className="mt-3 flex justify-end">
            <Link to="/ai-mentor">
              <Button size="sm" className="bg-violet-600 text-white hover:bg-violet-500">
                Open AI Mentor
              </Button>
            </Link>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

export function CodingWorkspacePage(
  props: CodingWorkspacePageProps,
): ReactElement {
  return (
    <AppShell
      topNavTitle={props.problemBundle?.problem.title ?? 'Coding Workspace'}
      topNavSubtitle="Astral Split IDE"
    >
      <CodingWorkspaceContent {...props} />
    </AppShell>
  );
}

export default CodingWorkspacePage;
