import { type ReactElement, useState } from 'react';

export type ZazuMood =
  | 'greeting'
  | 'idle'
  | 'happy'
  | 'thinking'
  | 'confused'
  | 'encouraging'
  | 'talking'
  | 'celebrating'
  | 'welcome'
  | 'returning'
  | 'encouragement'
  | 'stuck'
  | 'incorrect'
  | 'accepted';

export const ZAZU_MESSAGES: Record<ZazuMood, readonly string[]> = {
  greeting: [
    'Hey coder! Zazu is here. Ready to create something amazing today?',
    'Pick a challenge, test your logic, and grow step by step!',
  ],
  idle: [
    'Ready whenever you are! Click me for a hint or explanation.',
    'Take your time thinking through the problem.',
  ],
  happy: [
    'Nice work! That run looked clean.',
    'Great momentum—keep building on this step!',
  ],
  thinking: [
    'Hmm, let us check time and memory complexity or edge cases together.',
    'Try tracing the constraints to see where we can optimize.',
  ],
  confused: [
    "Don't worry! Let's inspect that error message together.",
    'Take another look at the syntax or boundary input—you have got this!',
  ],
  encouraging: [
    "Not quite! Mistakes help us learn. Let's try again!",
    "You're doing great! Every attempt brings you closer.",
  ],
  talking: [
    'Here is a quick walkthrough to help you move forward.',
  ],
  celebrating: [
    'Fantastic! You did it! Keep shining!',
    'All checks passed! Ready for your next challenge?',
  ],
  welcome: [
    'Hey coder! Zazu is here. Ready to create something amazing today?',
    'Pick a challenge, test your logic, and grow step by step!',
  ],
  returning: [
    'Welcome back, coder! Ready for another adventure?',
    "Look how far you've come. Keep shining!",
  ],
  encouragement: [
    "You're doing great! Keep going!",
    'Small steps today, big achievements tomorrow!',
    'Every problem you solve makes you stronger!',
  ],
  stuck: [
    "Don't worry! Take another look at the problem. You've got this!",
    'Try tracing the sample input line by line to spot the pattern.',
  ],
  incorrect: [
    "Not quite! Mistakes help us learn. Let's try again!",
    'Check edge cases and boundary inputs—you are getting closer!',
  ],
  accepted: [
    'Fantastic! You did it! Keep shining!',
    'All checks passed! Ready for your next challenge?',
  ],
};

export interface ZazuVoiceControls {
  isSpeaking: boolean;
  isMuted: boolean;
  speechSupported: boolean;
  onToggleMute: () => void;
  onReplay: () => void;
  onStop: () => void;
}

export interface ZazuCompanionProps {
  mood?: ZazuMood;
  message?: string;
  surface?: 'dark' | 'light';
  size?: 'sm' | 'companion' | 'md' | 'lg';
  layout?: 'horizontal' | 'stacked';
  interactive?: boolean;
  showBubble?: boolean;
  imageSrc?: string;
  alt?: string;
  className?: string;
  onInteract?: () => void;
  interactLabel?: string;
  voiceControls?: ZazuVoiceControls;
}

const SIZE_CLASSES: Record<
  'sm' | 'companion' | 'md' | 'lg',
  { img: string; platform: string }
> = {
  sm: { img: 'h-20 w-auto', platform: 'w-20 h-3.5' },
  companion: { img: 'h-28 w-auto', platform: 'w-24 h-4' },
  md: { img: 'h-32 w-auto sm:h-36', platform: 'w-28 h-4' },
  lg: { img: 'h-56 w-auto lg:h-64 xl:h-72', platform: 'w-44 h-5 lg:w-52' },
};

function getExpressionRingClass(mood: ZazuMood, isSpeaking: boolean): string {
  if (isSpeaking || mood === 'talking') {
    return 'ring-2 ring-violet-400/70 shadow-[0_0_24px_rgba(139,92,246,0.45)]';
  }
  if (mood === 'celebrating' || mood === 'accepted') {
    return 'ring-2 ring-emerald-400/70 shadow-[0_0_24px_rgba(16,185,129,0.4)]';
  }
  if (mood === 'confused' || mood === 'thinking' || mood === 'stuck') {
    return 'ring-2 ring-amber-400/60 shadow-[0_0_20px_rgba(251,191,36,0.3)]';
  }
  return '';
}

function getExpressionMotionClass(mood: ZazuMood, isSpeaking: boolean): string {
  if (isSpeaking || mood === 'talking') {
    return 'animate-pulse motion-reduce:animate-none';
  }
  if (mood === 'celebrating' || mood === 'accepted' || mood === 'happy') {
    return '-translate-y-0.5 scale-[1.03]';
  }
  if (mood === 'confused') {
    return '-rotate-2';
  }
  if (mood === 'thinking' || mood === 'stuck') {
    return 'rotate-1';
  }
  return '';
}

function getExpressionBadgeLabel(mood: ZazuMood, isSpeaking: boolean): string {
  if (isSpeaking || mood === 'talking') {
    return 'Speaking';
  }
  switch (mood) {
    case 'celebrating':
    case 'accepted':
      return 'Celebrating';
    case 'confused':
      return 'Inspecting';
    case 'thinking':
    case 'stuck':
      return 'Thinking';
    case 'happy':
      return 'Happy';
    case 'encouraging':
    case 'encouragement':
    case 'incorrect':
      return 'Encouraging';
    case 'greeting':
    case 'welcome':
    case 'returning':
      return 'Greeting';
    default:
      return 'Ready';
  }
}

export function ZazuCompanion({
  mood = 'welcome',
  message,
  surface = 'dark',
  size = 'md',
  layout = 'horizontal',
  interactive = true,
  showBubble = true,
  imageSrc = '/images/astral/byte-wave.png',
  alt = 'Zazu standing on a stone platform and waving in a cobalt-blue hoodie',
  className = '',
  onInteract,
  interactLabel = 'Talk to Zazu for another encouraging tip',
  voiceControls,
}: ZazuCompanionProps): ReactElement {
  const [tipIndex, setTipIndex] = useState(0);
  const [justReacted, setJustReacted] = useState(false);

  const pool = ZAZU_MESSAGES[mood];
  const displayMessage = message ?? pool[tipIndex % pool.length] ?? pool[0];
  const dimensions = SIZE_CLASSES[size];
  const isSpeaking = Boolean(voiceControls?.isSpeaking);

  const handleInteract = (): void => {
    if (!interactive) {
      return;
    }
    if (onInteract) {
      onInteract();
    } else {
      setTipIndex((prev) => (prev + 1) % pool.length);
    }
    setJustReacted(true);
    window.setTimeout(() => {
      setJustReacted(false);
    }, 300);
  };

  const bubbleClasses =
    surface === 'dark'
      ? 'border-white/20 bg-[#171033]/92 text-violet-50 shadow-fc-elevated'
      : 'border-fc-border bg-fc-card text-fc-ink shadow-fc-card';

  const platformClasses =
    surface === 'dark'
      ? 'bg-gradient-to-b from-[#4B3A78] to-[#261B49] border-t border-violet-300/35 shadow-[0_8px_18px_rgba(6,3,18,0.8)]'
      : 'bg-gradient-to-b from-[#DDD6FE] to-[#C4B5FD] border-t border-white/80 shadow-[0_6px_14px_rgba(109,40,217,0.18)]';

  const controlButtonClasses =
    surface === 'dark'
      ? 'border-white/15 bg-white/10 text-violet-100 hover:bg-white/20'
      : 'border-fc-border bg-fc-canvas text-fc-ink-secondary hover:bg-fc-surface-hover hover:text-fc-ink';

  const expressionRing = getExpressionRingClass(mood, isSpeaking);
  const expressionMotion = getExpressionMotionClass(mood, isSpeaking);
  const expressionLabel = getExpressionBadgeLabel(mood, isSpeaking);

  const figureContent = (
    <div
      className={`relative inline-flex flex-col items-center rounded-2xl p-1.5 select-none transition-all duration-300 ${expressionRing}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-2 rounded-full bg-violet-500/15 blur-xl"
      />
      <img
        src={imageSrc}
        alt={alt}
        className={`relative z-10 object-contain drop-shadow-[0_10px_18px_rgba(8,4,22,0.55)] transition-transform duration-300 motion-reduce:transform-none ${
          justReacted ? '-translate-y-1 scale-[1.04]' : ''
        } ${expressionMotion} ${dimensions.img}`}
      />
      {/* Grounded contact shadow directly under sneakers */}
      <div
        aria-hidden="true"
        className="relative z-10 -mt-2 h-2.5 w-3/4 rounded-full bg-[#070412]/65 blur-[3px]"
      />
      {/* Believable physical standing platform */}
      <div
        aria-hidden="true"
        className={`-mt-1.5 rounded-[100%] ${platformClasses} ${dimensions.platform}`}
      />
    </div>
  );

  return (
    <div
      className={`inline-flex ${
        layout === 'stacked'
          ? 'flex-col items-center gap-3 text-center'
          : 'items-end gap-3.5'
      } ${className}`.trim()}
    >
      {interactive ? (
        <button
          type="button"
          onClick={handleInteract}
          aria-label={interactLabel}
          title={interactLabel}
          className="group rounded-2xl transition-transform duration-200 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 motion-reduce:transform-none"
        >
          {figureContent}
        </button>
      ) : (
        figureContent
      )}

      {showBubble ? (
        <div
          aria-live="polite"
          className={`relative max-w-[300px] rounded-2xl border px-3.5 py-2.5 text-left backdrop-blur-md transition-all duration-200 ${bubbleClasses}`}
        >
          <div className="flex items-start gap-2">
            <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-fc-primary text-white">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-3 w-3"
              >
                <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
              </svg>
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="font-display text-[11px] font-bold uppercase tracking-wider text-fc-primary">
                  Zazu · {expressionLabel}
                </p>
                {isSpeaking ? (
                  <span
                    aria-hidden="true"
                    className="inline-flex items-end gap-0.5 h-3"
                  >
                    <span className="w-0.5 h-2 rounded-full bg-fc-primary animate-pulse motion-reduce:animate-none" />
                    <span className="w-0.5 h-3 rounded-full bg-fuchsia-400 animate-pulse motion-reduce:animate-none" />
                    <span className="w-0.5 h-1.5 rounded-full bg-fc-primary animate-pulse motion-reduce:animate-none" />
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs font-medium leading-snug">
                {displayMessage}
              </p>

              {voiceControls ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={voiceControls.onToggleMute}
                    aria-label={
                      voiceControls.isMuted
                        ? 'Unmute Zazu voice'
                        : 'Mute Zazu voice'
                    }
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/50 ${controlButtonClasses}`}
                  >
                    {voiceControls.isMuted ? 'Unmute' : 'Mute'}
                  </button>
                  <button
                    type="button"
                    onClick={voiceControls.onReplay}
                    disabled={!voiceControls.speechSupported}
                    aria-label="Replay Zazu message"
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/50 ${controlButtonClasses}`}
                  >
                    Replay
                  </button>
                  {voiceControls.isSpeaking ? (
                    <button
                      type="button"
                      onClick={voiceControls.onStop}
                      aria-label="Stop Zazu speaking"
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fc-primary/50 ${controlButtonClasses}`}
                    >
                      Stop
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
