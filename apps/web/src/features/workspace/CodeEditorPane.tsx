import { Button, Select, type SelectOption } from '@fun-code/ui';
import Editor, { type OnMount } from '@monaco-editor/react';
import {
  CheckCircle2,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { type ReactElement, useCallback, useMemo, useRef } from 'react';
import type {
  DraftSaveStatus,
  EditorThemeMode,
  RuntimeOption,
} from './types';

export interface CodeEditorPaneProps {
  code: string;
  onCodeChange: (value: string) => void;
  runtimes: readonly RuntimeOption[];
  fallbackLanguages?: readonly string[];
  runtimesLoading: boolean;
  runtimesError: string | null;
  selectedLanguageId: string;
  onLanguageChange: (languageId: string) => void;
  editorTheme: EditorThemeMode;
  onToggleTheme: () => void;
  fontSize: number;
  onFontSizeChange: (size: number) => void;
  onResetStarterCode: () => void;
  draftStatus: DraftSaveStatus;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onRun: () => void;
  onSubmit: () => void;
  isRunning: boolean;
  isSubmitting: boolean;
  canSubmit: boolean;
  canRun: boolean;
  onPasteLength: (charCount: number) => void;
  showPasteCoaching: boolean;
  onDismissPasteCoaching: () => void;
  onOpenAiCoach?: () => void;
}

const FONT_SIZE_OPTIONS: readonly SelectOption[] = [
  { value: '12', label: '12px' },
  { value: '14', label: '14px' },
  { value: '16', label: '16px' },
  { value: '18', label: '18px' },
  { value: '20', label: '20px' },
];

function mapMonacoLanguage(languageId: string): string {
  const id = languageId.toLowerCase();
  if (id.includes('python')) {
    return 'python';
  }
  if (id.includes('typescript')) {
    return 'typescript';
  }
  if (id.includes('javascript') || id.includes('node')) {
    return 'javascript';
  }
  if (id.includes('cpp') || id === 'c++' || id === 'c') {
    return 'cpp';
  }
  if (id.includes('java')) {
    return 'java';
  }
  if (id.includes('sql')) {
    return 'sql';
  }
  if (id.includes('go')) {
    return 'go';
  }
  if (id.includes('rust')) {
    return 'rust';
  }
  return 'plaintext';
}

function renderDraftStatus(status: DraftSaveStatus): ReactElement | null {
  if (status === 'saving') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fc-ink-muted">
        <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
        Saving draft…
      </span>
    );
  }
  if (status === 'saved') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fc-success">
        <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
        Saved locally
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="text-[11px] font-medium text-fc-danger">
        Draft save error
      </span>
    );
  }
  return null;
}

export function CodeEditorPane({
  code,
  onCodeChange,
  runtimes,
  fallbackLanguages = [],
  runtimesLoading,
  runtimesError,
  selectedLanguageId,
  onLanguageChange,
  editorTheme,
  onToggleTheme,
  fontSize,
  onFontSizeChange,
  onResetStarterCode,
  draftStatus,
  isFullscreen,
  onToggleFullscreen,
  onRun,
  onSubmit,
  isRunning,
  isSubmitting,
  canSubmit,
  canRun,
  onPasteLength,
  showPasteCoaching,
  onDismissPasteCoaching,
  onOpenAiCoach,
}: CodeEditorPaneProps): ReactElement {
  const pasteDisposableRef = useRef<{ dispose: () => void } | null>(null);

  const languageOptions: SelectOption[] = useMemo(() => {
    if (runtimes.length > 0) {
      return runtimes.map((runtime) => ({
        value: runtime.languageId,
        label: `${runtime.displayName} (${runtime.version})`,
      }));
    }
    return fallbackLanguages.map((langId) => ({
      value: langId,
      label: langId,
    }));
  }, [runtimes, fallbackLanguages]);

  const handleMount: OnMount = useCallback(
    (editor) => {
      pasteDisposableRef.current?.dispose();
      pasteDisposableRef.current = editor.onDidPaste((event) => {
        // SRS §9.4: measure approximate pasted character count only — never read clipboard.
        const model = editor.getModel();
        if (!model) {
          return;
        }
        const pastedLength = model.getValueInRange(event.range).length;
        onPasteLength(pastedLength);
      });
    },
    [onPasteLength],
  );

  return (
    <section
      aria-label="Code editor"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-fc-border bg-fc-card shadow-fc-card"
    >
      {/* Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fc-border bg-fc-canvas px-3.5 py-2.5 lg:flex-nowrap">
        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:flex-nowrap">
          <div className="w-40 shrink-0 xl:w-48">
            <Select
              aria-label="Programming language"
              value={selectedLanguageId}
              disabled={runtimesLoading || languageOptions.length === 0}
              options={
                languageOptions.length > 0
                  ? languageOptions
                  : [
                      {
                        value: selectedLanguageId || '',
                        label: runtimesLoading
                          ? 'Loading runtimes…'
                          : runtimesError
                            ? 'Runtimes unavailable'
                            : 'No runtimes enabled',
                      },
                    ]
              }
              onChange={(event) => {
                onLanguageChange(event.target.value);
              }}
            />
          </div>

          <div className="w-[84px] shrink-0">
            <Select
              aria-label="Editor font size"
              value={String(fontSize)}
              options={FONT_SIZE_OPTIONS}
              onChange={(event) => {
                onFontSizeChange(Number(event.target.value));
              }}
            />
          </div>

          <div className="flex shrink-0 items-center">
            {renderDraftStatus(draftStatus)}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={
              editorTheme === 'dark'
                ? 'Switch to light editor theme'
                : 'Switch to dark editor theme'
            }
            title={
              editorTheme === 'dark'
                ? 'Switch to light editor theme'
                : 'Switch to dark editor theme'
            }
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-fc-border bg-fc-card text-fc-ink-secondary transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            {editorTheme === 'dark' ? (
              <Sun aria-hidden="true" className="h-4 w-4" />
            ) : (
              <Moon aria-hidden="true" className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onResetStarterCode}
            aria-label="Reset to starter code"
            title="Reset to starter code"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-fc-border bg-fc-card px-3 text-xs font-semibold text-fc-ink-secondary transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Reset</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen editor' : 'Fullscreen editor'}
            title={isFullscreen ? 'Exit fullscreen editor' : 'Fullscreen editor'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-fc-border bg-fc-card text-fc-ink-secondary transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            {isFullscreen ? (
              <Minimize2 aria-hidden="true" className="h-4 w-4" />
            ) : (
              <Maximize2 aria-hidden="true" className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Responsible Copy/Paste Coaching Banner (SRS §9.4) */}
      {showPasteCoaching ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-200 bg-violet-50 px-4 py-2.5 text-xs text-fc-ink"
        >
          <div className="flex items-start gap-2">
            <Sparkles
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-fc-primary"
            />
            <p className="leading-snug">
              I noticed a large block of code was added. Before submitting, want
              to walk through how it handles the sample input together?
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onOpenAiCoach ? (
              <Button size="sm" variant="secondary" onClick={onOpenAiCoach}>
                Walk through with AI Coach
              </Button>
            ) : null}
            <button
              type="button"
              onClick={onDismissPasteCoaching}
              aria-label="Dismiss coaching prompt"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fc-ink-muted hover:bg-violet-100 hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Monaco Editor Surface */}
      <div className="relative min-h-[360px] flex-1">
        <Editor
          height="100%"
          language={mapMonacoLanguage(selectedLanguageId)}
          theme={editorTheme === 'dark' ? 'vs-dark' : 'vs'}
          value={code}
          onChange={(nextValue) => {
            onCodeChange(nextValue ?? '');
          }}
          onMount={handleMount}
          options={{
            fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
            fontSize,
            lineNumbers: 'on',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            wordWrap: 'on',
            padding: { top: 14, bottom: 14 },
          }}
        />
      </div>

      {/* Editor Footer Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-fc-border bg-fc-canvas px-4 py-3">
        <p className="font-mono text-[11px] leading-none text-fc-ink-muted">
          {runtimesError
            ? runtimesError
            : 'Isolated execution · JetBrains Mono'}
        </p>

        <div className="flex shrink-0 items-center gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canRun || isRunning || isSubmitting}
            isLoading={isRunning}
            leftIcon={<Play aria-hidden="true" className="h-3.5 w-3.5" />}
            onClick={onRun}
          >
            Run
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!canSubmit || isSubmitting || isRunning}
            isLoading={isSubmitting}
            leftIcon={<Send aria-hidden="true" className="h-3.5 w-3.5" />}
            onClick={onSubmit}
          >
            Submit
          </Button>
        </div>
      </div>
    </section>
  );
}
