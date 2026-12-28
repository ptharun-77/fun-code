import { Badge, Button, Card } from '@fun-code/ui';
import {
  Bug,
  Code2,
  Eye,
  Gauge,
  Lightbulb,
  Send,
  ShieldAlert,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import {
  type FormEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react';
import { sendAiCoachMessage, submitAiCoachFeedback } from './aiCoach.api';
import {
  type AiActionType,
  type AiChatMessage,
  type AiPolicyLevel,
  type AiTaskMode,
  HINT_LEVEL_LABELS,
  INITIAL_WELCOME_MESSAGES,
  QUICK_ACTIONS,
  TASK_MODE_LABELS,
} from './aiCoach.types';
import { AlgorithmVisualizer } from './AlgorithmVisualizer';
import { CoachAvatar } from './CoachAvatar';
import { CodeBlock } from './CodeBlock';

export interface AiCoachPanelProps {
  problemId?: string;
  taskMode?: AiTaskMode;
  policyLevel?: AiPolicyLevel;
  tenantId?: string;
  accessToken?: string;
  compact?: boolean;
}

const ACTION_ICONS: Record<string, ReactElement> = {
  explain: <Code2 className="h-4 w-4 text-fc-primary" />,
  hints: <Lightbulb className="h-4 w-4 text-amber-500" />,
  debug: <Bug className="h-4 w-4 text-rose-500" />,
  visualize: <Eye className="h-4 w-4 text-sky-500" />,
  complexity: <Gauge className="h-4 w-4 text-emerald-500" />,
  similar: <Sparkles className="h-4 w-4 text-fc-primary" />,
};

function renderMarkdownContent(content: string): ReactElement[] {
  const segments = content.split(/```(\w*)\n([\s\S]*?)```/g);
  const elements: ReactElement[] = [];

  for (let i = 0; i < segments.length; i += 3) {
    const textPart = segments[i];
    const langPart = segments[i + 1];
    const codePart = segments[i + 2];

    if (textPart && textPart.trim().length > 0) {
      elements.push(
        <p key={`p-${i}`} className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
          {textPart.trim()}
        </p>,
      );
    }
    if (typeof codePart === 'string') {
      elements.push(
        <CodeBlock key={`c-${i}`} language={langPart || 'ts'} code={codePart} />,
      );
    }
  }

  return elements;
}

export function AiCoachPanel({
  problemId = 'two-sum',
  taskMode = 'PRACTICE',
  policyLevel = 'FULL',
  tenantId,
  accessToken,
  compact = false,
}: AiCoachPanelProps): ReactElement {
  const [messages, setMessages] = useState<AiChatMessage[]>([
    ...INITIAL_WELCOME_MESSAGES,
  ]);
  const [input, setInput] = useState('');
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [hintLevel, setHintLevel] = useState(2);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const isDemoMode = !accessToken || !tenantId;
  const isRestricted = policyLevel === 'DISABLED';
  const hintLabel = HINT_LEVEL_LABELS[hintLevel] ?? 'Concept Hint';

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSendAction(
    action: AiActionType,
    promptText: string,
  ): Promise<void> {
    const trimmed = promptText.trim();
    if (!trimmed || isSending || isRestricted) {
      return;
    }

    const userMsg: AiChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      action,
      contentMarkdown: trimmed,
      hintLevel,
      hintLevelLabel: hintLabel,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setErrorMessage(null);
    setIsSending(true);

    try {
      const res = await sendAiCoachMessage({
        sessionId,
        tenantId,
        accessToken,
        problemId,
        taskMode,
        policyLevel,
        action,
        message: trimmed,
        currentHintLevel: hintLevel,
      });

      setSessionId(res.sessionId);
      setHintLevel(res.nextHintLevel);
      setMessages((prev) => [...prev, res.assistantMessage]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to reach AI Coach service. Please try again.',
      );
    } finally {
      setIsSending(false);
    }
  }

  function handleSubmit(event: FormEvent): void {
    event.preventDefault();
    void handleSendAction('PROGRESSIVE_HINT', input);
  }

  function handleFeedback(messageId: string, vote: 'up' | 'down'): void {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, feedback: vote } : m)),
    );
    void submitAiCoachFeedback({
      messageId,
      helpful: vote === 'up',
      tenantId,
      accessToken,
    });
  }

  return (
    <div
      className={`grid h-full gap-4 ${compact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-[1fr_300px]'}`}
    >
      {/* Left/Center Chat Panel */}
      <Card className="flex min-h-[540px] flex-col overflow-hidden p-0">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-fc-border bg-white px-5 py-4">
          <div className="flex items-center gap-3">
            <CoachAvatar size={40} />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                AI Coach — Your personal coding buddy! Ask anything.
              </h2>
              <p className="text-xs text-slate-500">
                Guided learning powered by the 8-step hint ladder
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isDemoMode && (
              <Badge variant="warning">Demo Mode — Local Preview</Badge>
            )}
            <Badge variant="indigo">
              Level {hintLevel}/8: {hintLabel}
            </Badge>
            <Badge variant={isRestricted ? 'danger' : 'success'}>
              {TASK_MODE_LABELS[taskMode]}
            </Badge>
          </div>
        </header>

        {/* Assessment Restriction Banner */}
        {isRestricted ? (
          <div className="flex flex-1 flex-col items-center justify-center bg-fc-canvas p-8 text-center">
            <div className="mb-3 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-fc-danger border border-red-200">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">
              AI Assistance Restricted
            </h3>
            <p className="mt-2 max-w-md text-sm text-slate-600">
              Institutional policy disables AI Coach chat during this active{' '}
              <strong>{TASK_MODE_LABELS[taskMode]}</strong>. Complete your work
              independently; permitted integrity signals are disclosed before the
              attempt begins.
            </p>
          </div>
        ) : (
          <>
            {/* Message Thread */}
            <div className="flex-1 space-y-4 overflow-y-auto bg-fc-canvas p-5">
              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="flex justify-end">
                    <div
                      className="max-w-[80%] rounded-2xl rounded-br-md px-4 py-2.5 text-sm text-white shadow-sm"
                      style={{ backgroundColor: '#6C5CE7' }}
                    >
                      {msg.contentMarkdown}
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex items-start gap-3">
                    <CoachAvatar size={34} />
                    <div className="max-w-[88%] flex-1 rounded-2xl rounded-tl-md border border-fc-border bg-white p-4 shadow-fc-card">
                      {msg.solutionDisclosure && (
                        <Badge variant="warning" className="mb-2">
                          Full Solution Disclosure
                        </Badge>
                      )}
                      {renderMarkdownContent(msg.contentMarkdown)}

                      {msg.visualizationPayload && (
                        <AlgorithmVisualizer
                          payload={msg.visualizationPayload}
                        />
                      )}

                      <div className="mt-3 flex items-center justify-between border-t border-fc-border pt-2">
                        <span className="text-[11px] text-slate-400">
                          Level {msg.hintLevel}/8 • {msg.hintLevelLabel}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => { handleFeedback(msg.id, 'up'); }}
                            aria-label="Helpful"
                            className={`rounded-lg p-1.5 transition-colors ${
                              msg.feedback === 'up'
                                ? 'bg-emerald-50 text-fc-success'
                                : 'text-slate-400 hover:bg-fc-primary-soft hover:text-fc-primary'
                            }`}
                          >
                            <ThumbsUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => { handleFeedback(msg.id, 'down'); }}
                            aria-label="Not helpful"
                            className={`rounded-lg p-1.5 transition-colors ${
                              msg.feedback === 'down'
                                ? 'bg-red-50 text-fc-danger'
                                : 'text-slate-400 hover:bg-fc-primary-soft hover:text-fc-primary'
                            }`}
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ),
              )}

              {isSending && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <CoachAvatar size={26} />
                  <span>Thinking through the next best hint...</span>
                </div>
              )}
              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-fc-danger"
                >
                  {errorMessage}
                </div>
              )}
              <div ref={endRef} />
            </div>

            {/* Bottom Input Bar */}
            <form
              onSubmit={handleSubmit}
              className="border-t border-fc-border bg-white p-4"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void handleSendAction(
                      'PROGRESSIVE_HINT',
                      'Give me the next hint level, please.',
                    );
                  }}
                  disabled={isSending || hintLevel >= 8}
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  Ask for Next Hint Level
                </Button>
                <span className="text-[11px] text-slate-400">
                  Hint progress: {hintLevel}/8
                </span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => { setInput(e.target.value); }}
                  placeholder="Ask your AI Coach a question..."
                  className="flex-1 rounded-xl border border-fc-border bg-fc-canvas px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-fc-primary focus:outline-none focus:ring-2 focus:ring-fc-primary-soft"
                  disabled={isSending}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={isSending || !input.trim()}
                  aria-label="Send message"
                >
                  <Send className="h-4 w-4" />
                  Send
                </Button>
              </div>
            </form>
          </>
        )}
      </Card>

      {/* Right Quick-Action Sidebar */}
      {!compact && (
        <aside className="space-y-3">
          <Card className="p-4">
            <h3 className="text-sm font-bold text-slate-900">
              What can I help you with?
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Pick a quick coaching mode below.
            </p>

            <div className="mt-3 space-y-2">
              {QUICK_ACTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={isRestricted || isSending}
                  onClick={() => {
                    void handleSendAction(item.action, item.prompt);
                  }}
                  className="w-full rounded-xl border border-fc-border bg-fc-canvas p-3 text-left transition-all hover:border-fc-primary hover:bg-fc-primary-soft disabled:opacity-50 disabled:pointer-events-none"
                >
                  <div className="flex items-center gap-2">
                    {ACTION_ICONS[item.id]}
                    <span className="text-sm font-semibold text-slate-900">
                      {item.label}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {item.description}
                  </p>
                </button>
              ))}
            </div>
          </Card>
        </aside>
      )}
    </div>
  );
}
