import {
  type SampleTestCase,
  type Submission,
  SubmissionStatus,
  Verdict,
} from '@fun-code/contracts';
import {
  Badge,
  type BadgeVariant,
  Button,
  EmptyState,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@fun-code/ui';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { type ReactElement, useState } from 'react';
import type { SampleRunResult } from './types';

export interface TestcaseResultPaneProps {
  sampleTestCases: readonly SampleTestCase[];
  customInput: string;
  onCustomInputChange: (value: string) => void;
  activeTab: 'testcase' | 'result';
  onTabChange: (tab: 'testcase' | 'result') => void;
  activeSubmission: Submission | null;
  sampleRunResult: SampleRunResult | null;
  executionError: string | null;
  onRetrySubmission?: (submissionId: string) => void;
  isRetrying?: boolean;
}

function verdictBadgeVariant(verdict?: Verdict): BadgeVariant {
  if (verdict === Verdict.ACCEPTED) {
    return 'success';
  }
  if (
    verdict === Verdict.WRONG_ANSWER ||
    verdict === Verdict.RUNTIME_ERROR ||
    verdict === Verdict.COMPILE_ERROR
  ) {
    return 'danger';
  }
  if (verdict) {
    return 'warning';
  }
  return 'indigo';
}

function isPendingStatus(status: SubmissionStatus): boolean {
  return status !== SubmissionStatus.COMPLETED;
}

export function TestcaseResultPane({
  sampleTestCases,
  customInput,
  onCustomInputChange,
  activeTab,
  onTabChange,
  activeSubmission,
  sampleRunResult,
  executionError,
  onRetrySubmission,
  isRetrying = false,
}: TestcaseResultPaneProps): ReactElement {
  const [selectedCaseIndex, setSelectedCaseIndex] = useState<number | 'custom'>(
    sampleTestCases.length > 0 ? 0 : 'custom',
  );

  const selectedSample =
    typeof selectedCaseIndex === 'number'
      ? sampleTestCases[selectedCaseIndex]
      : undefined;

  return (
    <section
      aria-label="Testcases and judge results"
      className="flex h-full min-h-[180px] flex-col overflow-hidden rounded-2xl border border-fc-border bg-fc-card shadow-fc-card"
    >
      <div className="flex-1 overflow-y-auto p-4">
        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            onTabChange(next === 'result' ? 'result' : 'testcase');
          }}
        >
          <TabsList aria-label="Testcase and result tabs">
            <TabsTrigger value="testcase">Testcase</TabsTrigger>
            <TabsTrigger value="result">Result</TabsTrigger>
          </TabsList>

          <TabsContent value="testcase" className="space-y-3 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {sampleTestCases.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setSelectedCaseIndex(idx);
                  }}
                  className={`rounded-lg border px-3 py-1 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 ${
                    selectedCaseIndex === idx
                      ? 'border-fc-primary bg-fc-primary-soft text-fc-primary'
                      : 'border-fc-border bg-fc-canvas text-fc-ink-secondary hover:bg-fc-surface-hover'
                  }`}
                >
                  Case {idx + 1}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setSelectedCaseIndex('custom');
                }}
                className={`rounded-lg border px-3 py-1 font-mono text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 ${
                  selectedCaseIndex === 'custom'
                    ? 'border-fc-primary bg-fc-primary-soft text-fc-primary'
                    : 'border-fc-border bg-fc-canvas text-fc-ink-secondary hover:bg-fc-surface-hover'
                }`}
              >
                + Custom
              </button>
            </div>

            {selectedCaseIndex === 'custom' || !selectedSample ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="workspace-custom-stdin"
                  className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-fc-ink-muted"
                >
                  Custom Standard Input
                </label>
                <textarea
                  id="workspace-custom-stdin"
                  rows={3}
                  value={customInput}
                  onChange={(event) => {
                    onCustomInputChange(event.target.value);
                  }}
                  placeholder="Enter custom input for sample run..."
                  className="w-full rounded-xl border border-fc-border bg-fc-canvas p-3 font-mono text-xs text-fc-ink focus:border-fc-primary focus:outline-none focus:ring-2 focus:ring-fc-primary/20"
                />
              </div>
            ) : (
              <div className="grid gap-3 font-mono text-xs sm:grid-cols-2">
                <div className="rounded-xl border border-fc-border bg-fc-canvas p-3">
                  <span className="block text-[10px] uppercase text-fc-ink-muted">
                    Input
                  </span>
                  <pre className="mt-1 whitespace-pre-wrap text-fc-ink">
                    {selectedSample.input}
                  </pre>
                </div>
                <div className="rounded-xl border border-fc-border bg-fc-canvas p-3">
                  <span className="block text-[10px] uppercase text-fc-ink-muted">
                    Expected Output
                  </span>
                  <pre className="mt-1 whitespace-pre-wrap text-fc-ink">
                    {selectedSample.expectedOutput}
                  </pre>
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="result" className="space-y-3 pt-3">
            {executionError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-fc-danger"
              >
                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{executionError}</span>
              </div>
            ) : null}

            {activeSubmission ? (
              <div
                aria-live="polite"
                className="space-y-3 rounded-xl border border-fc-border bg-fc-canvas p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {isPendingStatus(activeSubmission.status) ? (
                      <Loader2
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin text-fc-primary"
                      />
                    ) : activeSubmission.verdict === Verdict.ACCEPTED ? (
                      <CheckCircle2
                        aria-hidden="true"
                        className="h-4 w-4 text-fc-success"
                      />
                    ) : (
                      <AlertCircle
                        aria-hidden="true"
                        className="h-4 w-4 text-fc-danger"
                      />
                    )}
                    <Badge variant={verdictBadgeVariant(activeSubmission.verdict)}>
                      {activeSubmission.verdict ?? activeSubmission.status}
                    </Badge>
                    <span className="font-mono text-xs text-fc-ink-muted">
                      {activeSubmission.languageId}
                    </span>
                  </div>

                  {activeSubmission.verdict === Verdict.SYSTEM_ERROR &&
                  onRetrySubmission ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      isLoading={isRetrying}
                      leftIcon={<RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
                      onClick={() => {
                        onRetrySubmission(activeSubmission.id);
                      }}
                    >
                      Retry Job
                    </Button>
                  ) : null}
                </div>

                {/* Runtime & Memory only when returned by backend */}
                <div className="flex flex-wrap gap-4 font-mono text-xs text-fc-ink-secondary">
                  {activeSubmission.executionTimeMs !== undefined ? (
                    <span>Runtime: {activeSubmission.executionTimeMs} ms</span>
                  ) : null}
                  {activeSubmission.memoryUsedKb !== undefined ? (
                    <span>
                      Memory: {(activeSubmission.memoryUsedKb / 1024).toFixed(2)} MB
                    </span>
                  ) : null}
                  {activeSubmission.totalTestCount > 0 ? (
                    <span>
                      Passed: {activeSubmission.passedTestCount}/
                      {activeSubmission.totalTestCount}
                    </span>
                  ) : null}
                </div>

                {activeSubmission.verdict === Verdict.ACCEPTED ? (
                  <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-medium text-emerald-900">
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-fc-success" />
                    <span>All public and hidden judge checks passed!</span>
                  </div>
                ) : null}

                {activeSubmission.compileOutput ? (
                  <pre className="max-h-36 overflow-auto rounded-lg border border-fc-border bg-[#0E0A1F] p-3 font-mono text-xs text-rose-200">
                    {activeSubmission.compileOutput}
                  </pre>
                ) : null}

                {activeSubmission.errorMessage ? (
                  <pre className="max-h-36 overflow-auto rounded-lg border border-fc-border bg-[#0E0A1F] p-3 font-mono text-xs text-amber-200">
                    {activeSubmission.errorMessage}
                  </pre>
                ) : null}
              </div>
            ) : sampleRunResult ? (
              <div
                aria-live="polite"
                className="space-y-2 rounded-xl border border-fc-border bg-fc-canvas p-4 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Badge variant={verdictBadgeVariant(sampleRunResult.verdict)}>
                    {sampleRunResult.verdict ?? sampleRunResult.status}
                  </Badge>
                  {sampleRunResult.executionTimeMs !== undefined ? (
                    <span className="font-mono text-fc-ink-muted">
                      {sampleRunResult.executionTimeMs} ms
                    </span>
                  ) : null}
                </div>
                {sampleRunResult.stdout ? (
                  <pre className="overflow-auto rounded-lg border border-fc-border bg-[#0E0A1F] p-3 font-mono text-violet-100">
                    {sampleRunResult.stdout}
                  </pre>
                ) : null}
                {sampleRunResult.stderr ? (
                  <pre className="overflow-auto rounded-lg border border-fc-border bg-[#0E0A1F] p-3 font-mono text-rose-200">
                    {sampleRunResult.stderr}
                  </pre>
                ) : null}
              </div>
            ) : !executionError ? (
              <EmptyState
                icon={<Terminal aria-hidden="true" className="h-5 w-5" />}
                title="No execution result yet"
                description="Run a sample testcase or submit your code to stream live judge verdicts."
              />
            ) : null}
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}
