import {
  type Submission,
  SubmissionStatus,
  Verdict,
} from '@fun-code/contracts';
import {
  Button,
  ZazuCompanion,
  type ZazuMood,
  type ZazuVoiceControls,
} from '@fun-code/ui';
import { BookOpen, HelpCircle, Lightbulb, Repeat, Sparkles, X } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import type { SampleRunResult, WorkspaceProblemBundle } from './types';
import type { SpeakOptions } from './useZazuSpeech';

export interface ZazuWorkspaceCompanionProps {
  problemBundle: WorkspaceProblemBundle | null;
  activeSubmission: Submission | null;
  sampleRunResult: SampleRunResult | null;
  executionError: string | null;
  voiceControls: ZazuVoiceControls;
  onSpeak: (text: string, options?: SpeakOptions) => void;
  onOpenAiCoach?: () => void;
}

export interface ZazuEventState {
  mood: ZazuMood;
  caption: string;
  eventKey: string;
  priority: 'normal' | 'high';
}

export function deriveZazuWorkspaceState(
  problemBundle: WorkspaceProblemBundle | null,
  activeSubmission: Submission | null,
  sampleRunResult: SampleRunResult | null,
  executionError: string | null,
): ZazuEventState {
  if (executionError) {
    return {
      mood: 'confused',
      caption: `Oops! Something blocked execution. ${executionError}`,
      eventKey: `err:${executionError}`,
      priority: 'high',
    };
  }

  if (activeSubmission) {
    const verdict = activeSubmission.verdict;
    if (activeSubmission.status !== SubmissionStatus.COMPLETED && !verdict) {
      return {
        mood: 'thinking',
        caption: `Checking your ${activeSubmission.languageId} submission (${activeSubmission.status})…`,
        eventKey: `sub-pending:${activeSubmission.id}:${activeSubmission.status}`,
        priority: 'normal',
      };
    }

    if (verdict === Verdict.ACCEPTED) {
      return {
        mood: 'celebrating',
        caption: "Woohoo! You did it! That's a great solution!",
        eventKey: `sub-accepted:${activeSubmission.id}`,
        priority: 'high',
      };
    }

    if (verdict === Verdict.COMPILE_ERROR) {
      return {
        mood: 'confused',
        caption:
          "Oops! We found a compilation error. Let's fix it together.",
        eventKey: `sub-ce:${activeSubmission.id}`,
        priority: 'high',
      };
    }

    if (verdict === Verdict.RUNTIME_ERROR) {
      return {
        mood: 'confused',
        caption:
          "Uh oh, a runtime error popped up. Let's check array bounds and inputs together.",
        eventKey: `sub-re:${activeSubmission.id}`,
        priority: 'high',
      };
    }

    if (verdict === Verdict.TLE) {
      return {
        mood: 'thinking',
        caption:
          "Whoa, time limit exceeded! Let's see if we can optimize the approach.",
        eventKey: `sub-tle:${activeSubmission.id}`,
        priority: 'high',
      };
    }

    if (verdict === Verdict.MLE) {
      return {
        mood: 'thinking',
        caption:
          "Memory limit exceeded! Let's check large allocations or recursion depth.",
        eventKey: `sub-mle:${activeSubmission.id}`,
        priority: 'high',
      };
    }

    if (verdict === Verdict.WRONG_ANSWER) {
      return {
        mood: 'encouraging',
        caption:
          "Not quite! That's okay. Let's look at the logic together.",
        eventKey: `sub-wa:${activeSubmission.id}`,
        priority: 'high',
      };
    }

    if (verdict) {
      return {
        mood: 'encouraging',
        caption: `Submission finished with ${verdict}. Let's review the output together.`,
        eventKey: `sub-other:${activeSubmission.id}:${verdict}`,
        priority: 'high',
      };
    }
  }

  if (sampleRunResult) {
    if (sampleRunResult.stderr || sampleRunResult.compileOutput) {
      return {
        mood: 'confused',
        caption:
          "Oops! Your sample run hit an error. Let's trace the output together.",
        eventKey: `run-err:${sampleRunResult.stderr ?? sampleRunResult.compileOutput}`,
        priority: 'high',
      };
    }
    return {
      mood: 'happy',
      caption:
        'Nice work! That sample run succeeded. Ready to submit when you are!',
      eventKey: `run-ok:${sampleRunResult.status}:${sampleRunResult.stdout ?? ''}`,
      priority: 'normal',
    };
  }

  if (problemBundle) {
    return {
      mood: 'greeting',
      caption: `Hey there! Ready to solve ${problemBundle.problem.title}? Let's do this!`,
      eventKey: `problem:${problemBundle.problem.id}`,
      priority: 'normal',
    };
  }

  return {
    mood: 'idle',
    caption:
      'Hey there! Ready to solve a fun coding challenge? Let’s do this!',
    eventKey: 'idle',
    priority: 'normal',
  };
}

export function ZazuWorkspaceCompanion({
  problemBundle,
  activeSubmission,
  sampleRunResult,
  executionError,
  voiceControls,
  onSpeak,
  onOpenAiCoach,
}: ZazuWorkspaceCompanionProps): ReactElement {
  const [panelOpen, setPanelOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [customActionReply, setCustomActionReply] = useState<{
    mood: ZazuMood;
    text: string;
  } | null>(null);
  const [hintIndex, setHintIndex] = useState(0);
  const [exampleIndex, setExampleIndex] = useState(0);

  const eventState = deriveZazuWorkspaceState(
    problemBundle,
    activeSubmission,
    sampleRunResult,
    executionError,
  );

  // Reset manual reply & announce meaningful coding/judge events
  useEffect(() => {
    setCustomActionReply(null);
    if (eventState.eventKey.startsWith('sub-pending:')) {
      return;
    }
    onSpeak(eventState.caption, {
      dedupeKey: eventState.eventKey,
      priority: eventState.priority,
    });
  }, [eventState.caption, eventState.eventKey, eventState.priority, onSpeak]);

  const activeMood = voiceControls.isSpeaking
    ? 'talking'
    : (customActionReply?.mood ?? eventState.mood);
  const activeCaption = customActionReply?.text ?? eventState.caption;

  const triggerZazuReply = (mood: ZazuMood, text: string): void => {
    setCustomActionReply({ mood, text });
    onSpeak(text, { userInitiated: true });
  };

  const handleGiveHint = (): void => {
    const hints = problemBundle?.hints ?? [];
    if (hints.length === 0) {
      triggerZazuReply(
        'idle',
        'No built-in hints are attached to this problem yet. Try tracing the sample inputs step by step.',
      );
      return;
    }
    const hint = hints[hintIndex % hints.length] ?? hints[0];
    if (!hint) {
      return;
    }
    setHintIndex((prev) => (prev + 1) % hints.length);
    triggerZazuReply('thinking', `Hint ${hintIndex + 1}: ${hint}`);
  };

  const handleExplainError = (): void => {
    if (executionError) {
      triggerZazuReply('confused', `Execution error: ${executionError}`);
      return;
    }
    if (activeSubmission?.compileOutput) {
      triggerZazuReply(
        'confused',
        `Compiler output reported: ${activeSubmission.compileOutput.slice(0, 180)}`,
      );
      return;
    }
    if (activeSubmission?.errorMessage) {
      triggerZazuReply(
        'confused',
        `Runtime feedback: ${activeSubmission.errorMessage.slice(0, 180)}`,
      );
      return;
    }
    if (sampleRunResult?.stderr) {
      triggerZazuReply(
        'confused',
        `Sample run error: ${sampleRunResult.stderr.slice(0, 180)}`,
      );
      return;
    }
    if (activeSubmission?.verdict && activeSubmission.verdict !== Verdict.ACCEPTED) {
      triggerZazuReply('encouraging', eventState.caption);
      return;
    }
    triggerZazuReply(
      'idle',
      'No active compiler or runtime error right now. Run or submit your code first!',
    );
  };

  const handleExplainConcept = (): void => {
    if (!problemBundle) {
      triggerZazuReply(
        'idle',
        'Load a problem first so I can summarize its topic tags and constraints.',
      );
      return;
    }
    const tags =
      problemBundle.problem.tags.length > 0
        ? problemBundle.problem.tags.join(', ')
        : 'core problem solving';
    triggerZazuReply(
      'talking',
      `${problemBundle.problem.title} focuses on ${tags}. Watch the ${problemBundle.version.timeLimitMs} millisecond time limit and ${problemBundle.version.memoryLimitMb} megabyte memory cap.`,
    );
  };

  const handleAnotherExample = (): void => {
    const samples = problemBundle?.version.sampleTestCases ?? [];
    if (samples.length === 0) {
      triggerZazuReply(
        'idle',
        'No sample testcases are attached to this problem.',
      );
      return;
    }
    const nextIdx = (exampleIndex + 1) % samples.length;
    setExampleIndex(nextIdx);
    const sample = samples[nextIdx];
    if (!sample) {
      return;
    }
    const explanation = sample.explanation
      ? ` ${sample.explanation}`
      : '';
    triggerZazuReply(
      'talking',
      `Example ${nextIdx + 1}: input ${sample.input.replace(/\n/g, ' | ')} expects output ${sample.expectedOutput}.${explanation}`,
    );
  };

  if (minimized) {
    return (
      <div className="flex items-center justify-end">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            setMinimized(false);
          }}
        >
          Show Zazu Companion
        </Button>
      </div>
    );
  }

  return (
    <div className="relative rounded-2xl border border-fc-border bg-gradient-to-r from-fc-card via-fc-card to-violet-50/60 p-4 shadow-fc-card">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <ZazuCompanion
          mood={activeMood}
          message={activeCaption}
          surface="light"
          size="companion"
          onInteract={() => {
            setPanelOpen((prev) => !prev);
          }}
          interactLabel="Open Zazu interactive actions"
          voiceControls={voiceControls}
        />

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={panelOpen}
            onClick={() => {
              setPanelOpen((prev) => !prev);
            }}
          >
            {panelOpen ? 'Hide Actions' : 'Ask Zazu'}
          </Button>
          <button
            type="button"
            onClick={() => {
              voiceControls.onStop();
              setMinimized(true);
            }}
            aria-label="Minimize Zazu companion"
            title="Minimize Zazu companion"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-fc-border text-fc-ink-muted hover:bg-fc-surface-hover hover:text-fc-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/40"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </div>

      {panelOpen ? (
        <div
          role="region"
          aria-label="Zazu interactive actions"
          className="mt-3 flex flex-wrap items-center gap-2 border-t border-fc-border pt-3"
        >
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<Lightbulb aria-hidden="true" className="h-3.5 w-3.5" />}
            onClick={handleGiveHint}
          >
            Give me a hint
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<HelpCircle aria-hidden="true" className="h-3.5 w-3.5" />}
            onClick={handleExplainError}
          >
            Explain this error
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<BookOpen aria-hidden="true" className="h-3.5 w-3.5" />}
            onClick={handleExplainConcept}
          >
            Explain the concept
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<Sparkles aria-hidden="true" className="h-3.5 w-3.5" />}
            onClick={handleAnotherExample}
          >
            Give another example
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            leftIcon={<Repeat aria-hidden="true" className="h-3.5 w-3.5" />}
            onClick={() => {
              voiceControls.onReplay();
            }}
          >
            Repeat what you said
          </Button>
          {onOpenAiCoach ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenAiCoach}
            >
              AI Coach Status
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
