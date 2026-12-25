import {
  DifficultyLevel,
  type Submission,
  Verdict,
} from '@fun-code/contracts';
import {
  Badge,
  type BadgeVariant,
  Button,
  EmptyState,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@fun-code/ui';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Lightbulb,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { Link } from 'react-router-dom';
import type { WorkspaceProblemBundle } from './types';

export interface ProblemStatementPaneProps {
  bundle: WorkspaceProblemBundle | null;
  submissions: readonly Submission[];
  submissionsLoading: boolean;
  submissionsError: string | null;
  onRefreshSubmissions?: () => void;
  onOpenAiCoach?: () => void;
}

function difficultyVariant(level: DifficultyLevel): BadgeVariant {
  if (level === DifficultyLevel.EASY) {
    return 'success';
  }
  if (level === DifficultyLevel.MEDIUM) {
    return 'warning';
  }
  return 'danger';
}

function verdictVariant(verdict?: Verdict): BadgeVariant {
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

function renderInlineMarkdown(text: string): ReactElement[] {
  const tokens: ReactElement[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(text);
  let keyIndex = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push(
        <span key={keyIndex++}>{text.slice(lastIndex, match.index)}</span>,
      );
    }

    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={keyIndex++}
          className="rounded-md border border-fc-border bg-fc-canvas px-1.5 py-0.5 font-mono text-[12px] font-medium text-fc-primary"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={keyIndex++} className="font-semibold text-fc-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    }

    lastIndex = match.index + token.length;
    match = pattern.exec(text);
  }

  if (lastIndex < text.length) {
    tokens.push(<span key={keyIndex++}>{text.slice(lastIndex)}</span>);
  }

  return tokens;
}

function renderFormattedLines(text: string): ReactElement {
  const blocks = text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  return (
    <div className="space-y-3 text-sm leading-relaxed text-fc-ink-secondary">
      {blocks.map((block, index) => {
        if (block.startsWith('```')) {
          const code = block.replace(/^```[^\n]*\n?/, '').replace(/```$/, '');
          return (
            <pre
              key={index}
              className="overflow-x-auto rounded-xl border border-fc-border bg-[#0E0A1F] p-3.5 font-mono text-xs text-violet-100"
            >
              <code>{code}</code>
            </pre>
          );
        }

        if (block.startsWith('### ')) {
          return (
            <h3
              key={index}
              className="font-display text-sm font-bold text-fc-ink"
            >
              {renderInlineMarkdown(block.slice(4))}
            </h3>
          );
        }

        if (block.startsWith('## ') || block.startsWith('# ')) {
          const offset = block.startsWith('## ') ? 3 : 2;
          return (
            <h2
              key={index}
              className="font-display text-base font-bold text-fc-ink"
            >
              {renderInlineMarkdown(block.slice(offset))}
            </h2>
          );
        }

        const lines = block.split('\n');
        if (lines.every((line) => /^[-*]\s+/.test(line.trim()))) {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5">
              {lines.map((line, li) => (
                <li key={li}>
                  {renderInlineMarkdown(line.trim().replace(/^[-*]\s+/, ''))}
                </li>
              ))}
            </ul>
          );
        }

        if (lines.every((line) => /^\d+\.\s+/.test(line.trim()))) {
          return (
            <ol key={index} className="list-decimal space-y-1 pl-5">
              {lines.map((line, li) => (
                <li key={li}>
                  {renderInlineMarkdown(line.trim().replace(/^\d+\.\s+/, ''))}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={index} className="whitespace-pre-line">
            {renderInlineMarkdown(block)}
          </p>
        );
      })}
    </div>
  );
}

export function ProblemStatementPane({
  bundle,
  submissions,
  submissionsLoading,
  submissionsError,
  onRefreshSubmissions,
  onOpenAiCoach,
}: ProblemStatementPaneProps): ReactElement {
  const [activeTab, setActiveTab] = useState('description');
  const [revealedHints, setRevealedHints] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (key: string, value: string): void => {
    if (typeof navigator !== 'undefined') {
      void navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    }
  };

  if (!bundle) {
    return (
      <div className="flex h-full flex-col rounded-2xl border border-fc-border bg-fc-card p-5 shadow-fc-card">
        <div className="mb-4 flex items-center justify-between border-b border-fc-border pb-3">
          <Link
            to="/problems"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-fc-primary transition-colors hover:text-fc-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40 rounded"
          >
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to Problems
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            icon={<BookOpen aria-hidden="true" className="h-5 w-5" />}
            title="No problem loaded"
            description="Select a problem from the catalogue or connect the Problem CMS endpoint to view its statement, examples, and constraints."
            action={
              <Link to="/problems">
                <Button variant="secondary" size="sm">
                  Browse Problems
                </Button>
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const { problem, version, hints = [] } = bundle;

  return (
    <section
      aria-label="Problem statement and submissions"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-fc-border bg-fc-card shadow-fc-card"
    >
      {/* Top Problem Header */}
      <div className="border-b border-fc-border bg-gradient-to-r from-[#140E2C] via-[#1C133E] to-[#24164A] px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            to="/problems"
            className="inline-flex items-center gap-1.5 rounded text-xs font-semibold text-violet-200 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
            Back to Problems
          </Link>

          <div className="flex items-center gap-2">
            <Badge variant={difficultyVariant(problem.difficulty)}>
              {problem.difficulty}
            </Badge>
            {onOpenAiCoach ? (
              <button
                type="button"
                onClick={onOpenAiCoach}
                className="inline-flex items-center gap-1 rounded-full border border-fuchsia-300/35 bg-white/10 px-2.5 py-0.5 text-xs font-medium text-violet-100 transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <Sparkles aria-hidden="true" className="h-3 w-3 text-fuchsia-300" />
                AI Coach
              </button>
            ) : null}
          </div>
        </div>

        <h1 className="mt-2 font-display text-lg font-extrabold tracking-tight text-white sm:text-xl">
          {problem.title}
        </h1>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-violet-200/85">
          <span className="inline-flex items-center gap-1 font-mono">
            <Clock aria-hidden="true" className="h-3 w-3" />
            {version.timeLimitMs} ms · {version.memoryLimitMb} MB
          </span>
          {problem.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-md border border-white/15 bg-white/10 px-2 py-0.5 font-mono text-[11px] text-violet-100"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>

      {/* Scrollable Tabs Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList aria-label="Problem tabs">
            <TabsTrigger value="description">Description</TabsTrigger>
            <TabsTrigger value="submissions">
              Submissions ({submissions.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="description" className="space-y-6 pt-4">
            {renderFormattedLines(version.statementMarkdown)}

            {version.inputFormat || version.outputFormat ? (
              <div className="grid gap-3 rounded-xl border border-fc-border bg-fc-canvas p-4 text-xs sm:grid-cols-2">
                {version.inputFormat ? (
                  <div>
                    <p className="font-mono font-semibold uppercase tracking-wider text-fc-ink-muted">
                      Input Format
                    </p>
                    <p className="mt-1 whitespace-pre-line text-fc-ink-secondary">
                      {version.inputFormat}
                    </p>
                  </div>
                ) : null}
                {version.outputFormat ? (
                  <div>
                    <p className="font-mono font-semibold uppercase tracking-wider text-fc-ink-muted">
                      Output Format
                    </p>
                    <p className="mt-1 whitespace-pre-line text-fc-ink-secondary">
                      {version.outputFormat}
                    </p>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Sample Examples */}
            {version.sampleTestCases.length > 0 ? (
              <div className="space-y-3">
                <h2 className="font-display text-sm font-bold text-fc-ink">
                  Examples
                </h2>
                {version.sampleTestCases.map((sample, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-xl border border-fc-border bg-fc-canvas p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-fc-primary">
                        Example {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          handleCopy(`sample-${idx}`, sample.input);
                        }}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-fc-ink-muted transition-colors hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
                      >
                        {copiedKey === `sample-${idx}` ? (
                          <>
                            <Check aria-hidden="true" className="h-3 w-3 text-fc-success" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy aria-hidden="true" className="h-3 w-3" />
                            Copy Input
                          </>
                        )}
                      </button>
                    </div>
                    <div className="grid gap-2 font-mono sm:grid-cols-2">
                      <div className="rounded-lg border border-fc-border bg-fc-card p-2.5">
                        <span className="block text-[10px] uppercase text-fc-ink-muted">
                          Input
                        </span>
                        <pre className="mt-1 whitespace-pre-wrap text-fc-ink">
                          {sample.input}
                        </pre>
                      </div>
                      <div className="rounded-lg border border-fc-border bg-fc-card p-2.5">
                        <span className="block text-[10px] uppercase text-fc-ink-muted">
                          Expected Output
                        </span>
                        <pre className="mt-1 whitespace-pre-wrap text-fc-ink">
                          {sample.expectedOutput}
                        </pre>
                      </div>
                    </div>
                    {sample.explanation ? (
                      <p className="text-fc-ink-secondary">
                        <strong className="text-fc-ink">Explanation:</strong>{' '}
                        {sample.explanation}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {/* Constraints */}
            {version.constraintsMarkdown ? (
              <div className="space-y-2">
                <h2 className="font-display text-sm font-bold text-fc-ink">
                  Constraints
                </h2>
                <div className="rounded-xl border border-fc-border bg-fc-canvas p-3.5 font-mono text-xs whitespace-pre-line text-fc-ink-secondary">
                  {version.constraintsMarkdown}
                </div>
              </div>
            ) : null}

            {/* Progressive Hints */}
            {hints.length > 0 ? (
              <div className="space-y-2 border-t border-fc-border pt-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-display text-sm font-bold text-fc-ink">
                    <Lightbulb aria-hidden="true" className="h-4 w-4 text-amber-500" />
                    Progressive Hints ({revealedHints}/{hints.length})
                  </span>
                  {revealedHints < hints.length ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRevealedHints((prev) =>
                          Math.min(hints.length, prev + 1),
                        );
                      }}
                      rightIcon={<ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />}
                    >
                      Reveal Next Hint
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRevealedHints(0);
                      }}
                      rightIcon={<ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />}
                    >
                      Collapse Hints
                    </Button>
                  )}
                </div>

                {hints.slice(0, revealedHints).map((hint, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-950"
                  >
                    <strong className="font-mono">Hint {idx + 1}:</strong> {hint}
                  </div>
                ))}
              </div>
            ) : null}
          </TabsContent>

          <TabsContent value="submissions" className="space-y-3 pt-4">
            {submissionsLoading ? (
              <div className="space-y-2.5" aria-label="Loading submissions">
                <Skeleton className="h-12 w-full rounded-xl" />
                <Skeleton className="h-12 w-full rounded-xl" />
              </div>
            ) : submissionsError ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-fc-danger"
              >
                <span>{submissionsError}</span>
                {onRefreshSubmissions ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onRefreshSubmissions}
                  >
                    Retry
                  </Button>
                ) : null}
              </div>
            ) : submissions.length === 0 ? (
              <EmptyState
                icon={<Terminal aria-hidden="true" className="h-5 w-5" />}
                title="No submissions yet"
                description="Your verified judge submissions for this problem will appear here."
              />
            ) : (
              <ul className="divide-y divide-fc-border">
                {submissions.map((sub) => (
                  <li
                    key={sub.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-mono font-semibold text-fc-ink">
                        {sub.languageId}
                      </p>
                      <p className="text-fc-ink-muted">
                        {sub.executionTimeMs !== undefined
                          ? `${sub.executionTimeMs} ms`
                          : 'Pending runtime'}
                        {sub.memoryUsedKb !== undefined
                          ? ` · ${(sub.memoryUsedKb / 1024).toFixed(1)} MB`
                          : ''}
                      </p>
                    </div>
                    <Badge variant={verdictVariant(sub.verdict)}>
                      {sub.verdict ?? sub.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}
