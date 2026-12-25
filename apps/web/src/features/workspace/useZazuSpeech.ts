import { useCallback, useEffect, useRef, useState } from 'react';

const MUTE_STORAGE_KEY = 'fc:zazu:muted';
const SPEECH_COOLDOWN_MS = 1200;

const MALE_VOICE_HINT =
  /\b(prabhat|rishi|neeraj|aarav|arjun|ravi|guy|andrew|brian|christopher|ryan|thomas|george|daniel|alex|fred|aaron|arthur|oliver|david|mark|james|liam|noah|male)\b/i;

const FEMALE_VOICE_HINT =
  /\b(neerja|heera|priya|kavya|jenny|aria|zira|samantha|victoria|karen|moira|tessa|fiona|hazel|susan|linda|female|libby|sonia|michelle|natasha)\b/i;

const NATURAL_VOICE_HINT = /\b(natural|neural|online|google|microsoft)\b/i;

/**
 * Selects the best available installed browser voice for Zazu:
 * 1. English (India) male-sounding voice
 * 2. English (US/UK) male-sounding voice
 * 3. Any English male-sounding voice
 * 4. Best available English (India / US / UK / any en) voice
 */
export function selectPreferredZazuVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  if (voices.length === 0) {
    return null;
  }

  let bestVoice: SpeechSynthesisVoice | null = null;
  let bestScore = -1;

  for (const voice of voices) {
    const lang = voice.lang.toLowerCase();
    if (!lang.startsWith('en')) {
      continue;
    }

    let score = 0;
    const isIndia = lang === 'en-in' || lang.startsWith('en-in-');
    const isUsOrUk =
      lang === 'en-us' ||
      lang === 'en-gb' ||
      lang.startsWith('en-us-') ||
      lang.startsWith('en-gb-');

    if (isIndia) {
      score += 40;
    } else if (isUsOrUk) {
      score += 28;
    } else {
      score += 12;
    }

    if (MALE_VOICE_HINT.test(voice.name)) {
      score += 100;
    } else if (!FEMALE_VOICE_HINT.test(voice.name)) {
      score += 20;
    }

    if (NATURAL_VOICE_HINT.test(voice.name)) {
      score += 15;
    }

    if (voice.localService) {
      score += 2;
    }

    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice ?? voices[0] ?? null;
}

function readInitialMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function'
  );
}

export interface SpeakOptions {
  /** Unique key for deduplicating repeated React renders / realtime updates */
  dedupeKey?: string;
  /** Bypass autoplay queue when triggered directly by a user click */
  userInitiated?: boolean;
  /** High-priority verdicts/errors should not be interrupted by lower-priority tips */
  priority?: 'normal' | 'high';
}

export interface UseZazuSpeechResult {
  speechSupported: boolean;
  isSpeaking: boolean;
  isMuted: boolean;
  hasUserGesture: boolean;
  selectedVoiceName: string | null;
  lastSpokenText: string | null;
  speak: (text: string, options?: SpeakOptions) => void;
  stop: () => void;
  replay: () => void;
  toggleMute: () => void;
}

/**
 * Modular Web Speech API TTS hook for Zazu.
 * Prefers a warm young male English voice (en-IN -> en-US/GB -> en),
 * attempts automatic speech on workspace events, queues blocked autoplay until
 * the first genuine user interaction, and avoids interrupting high-priority cues.
 */
export function useZazuSpeech(): UseZazuSpeechResult {
  const speechSupported = isSpeechSynthesisSupported();
  const [isMuted, setIsMuted] = useState<boolean>(() => readInitialMuted());
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [hasUserGesture, setHasUserGesture] = useState(false);
  const [selectedVoiceName, setSelectedVoiceName] = useState<string | null>(
    null,
  );
  const [lastSpokenText, setLastSpokenText] = useState<string | null>(null);

  const selectedVoiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const lastDedupeKeyRef = useRef<string | null>(null);
  const lastSpokenAtRef = useRef<number>(0);
  const lastTextRef = useRef<string | null>(null);
  const queuedAutoplayRef = useRef<string | null>(null);
  const activePriorityRef = useRef<'normal' | 'high'>('normal');
  const isSpeakingRef = useRef(false);
  const hasUserGestureRef = useRef(false);
  const autoplayCheckTimerRef = useRef<number | null>(null);

  // Sync voice list (browsers like Chrome populate voices asynchronously)
  useEffect(() => {
    if (!speechSupported) {
      return undefined;
    }

    const updateVoices = (): void => {
      if (typeof window.speechSynthesis.getVoices !== 'function') {
        return;
      }
      const voices = window.speechSynthesis.getVoices();
      const preferred = selectPreferredZazuVoice(voices);
      selectedVoiceRef.current = preferred;
      setSelectedVoiceName(preferred?.name ?? null);
    };

    updateVoices();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
      return () => {
        window.speechSynthesis.removeEventListener(
          'voiceschanged',
          updateVoices,
        );
      };
    }
    return undefined;
  }, [speechSupported]);

  const clearAutoplayTimer = useCallback(() => {
    if (autoplayCheckTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(autoplayCheckTimerRef.current);
      autoplayCheckTimerRef.current = null;
    }
  }, []);

  const performUtterance = useCallback(
    (text: string, priority: 'normal' | 'high', isAutoplayAttempt: boolean) => {
      if (!speechSupported || isMuted) {
        return;
      }

      clearAutoplayTimer();
      window.speechSynthesis.cancel();

      const utterance = new window.SpeechSynthesisUtterance(text);
      if (selectedVoiceRef.current) {
        utterance.voice = selectedVoiceRef.current;
        utterance.lang = selectedVoiceRef.current.lang;
      } else {
        utterance.lang = 'en-IN';
      }
      // Warm, cheerful young male tuning without cartoonishly high pitch
      utterance.rate = 1.02;
      utterance.pitch = 1.08;
      utterance.volume = 1;

      activePriorityRef.current = priority;

      utterance.onstart = () => {
        clearAutoplayTimer();
        queuedAutoplayRef.current = null;
        hasUserGestureRef.current = true;
        setHasUserGesture(true);
        isSpeakingRef.current = true;
        setIsSpeaking(true);
      };

      utterance.onend = () => {
        clearAutoplayTimer();
        isSpeakingRef.current = false;
        activePriorityRef.current = 'normal';
        setIsSpeaking(false);
      };

      utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
        clearAutoplayTimer();
        isSpeakingRef.current = false;
        activePriorityRef.current = 'normal';
        setIsSpeaking(false);
        if (event.error === 'not-allowed' && !hasUserGestureRef.current) {
          queuedAutoplayRef.current = text;
        }
      };

      window.speechSynthesis.speak(utterance);

      // If browser silently blocks autoplay before a user gesture without firing onerror,
      // queue the greeting so the first genuine interaction speaks it immediately.
      if (isAutoplayAttempt && !hasUserGestureRef.current) {
        autoplayCheckTimerRef.current = window.setTimeout(() => {
          if (
            !isSpeakingRef.current &&
            !hasUserGestureRef.current &&
            !window.speechSynthesis.speaking
          ) {
            queuedAutoplayRef.current = text;
          }
        }, 350);
      }
    },
    [clearAutoplayTimer, isMuted, speechSupported],
  );

  // Flush any autoplay-blocked greeting on first genuine user interaction
  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const onFirstGesture = (): void => {
      hasUserGestureRef.current = true;
      setHasUserGesture(true);
      const pending = queuedAutoplayRef.current;
      if (pending && !isMuted && speechSupported) {
        queuedAutoplayRef.current = null;
        performUtterance(pending, 'normal', false);
      }
    };

    window.addEventListener('pointerdown', onFirstGesture, {
      once: true,
      passive: true,
    });
    window.addEventListener('keydown', onFirstGesture, {
      once: true,
      passive: true,
    });

    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, [isMuted, performUtterance, speechSupported]);

  // Safely cancel speech when tab is hidden or component unmounts
  useEffect(() => {
    if (typeof document === 'undefined') {
      return undefined;
    }

    const handleVisibility = (): void => {
      if (document.hidden && isSpeechSynthesisSupported()) {
        clearAutoplayTimer();
        window.speechSynthesis.cancel();
        isSpeakingRef.current = false;
        setIsSpeaking(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      clearAutoplayTimer();
      if (isSpeechSynthesisSupported()) {
        window.speechSynthesis.cancel();
      }
    };
  }, [clearAutoplayTimer]);

  const stop = useCallback(() => {
    clearAutoplayTimer();
    queuedAutoplayRef.current = null;
    if (speechSupported) {
      window.speechSynthesis.cancel();
    }
    isSpeakingRef.current = false;
    activePriorityRef.current = 'normal';
    setIsSpeaking(false);
  }, [clearAutoplayTimer, speechSupported]);

  const speak = useCallback(
    (text: string, options?: SpeakOptions) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }

      const priority = options?.priority ?? 'normal';
      const now = Date.now();

      if (options?.dedupeKey && options.dedupeKey === lastDedupeKeyRef.current) {
        return;
      }
      if (
        !options?.userInitiated &&
        trimmed === lastTextRef.current &&
        now - lastSpokenAtRef.current < SPEECH_COOLDOWN_MS
      ) {
        return;
      }

      // Do not interrupt a high-priority announcement with a normal-priority cue
      if (
        !options?.userInitiated &&
        isSpeakingRef.current &&
        activePriorityRef.current === 'high' &&
        priority === 'normal'
      ) {
        return;
      }

      if (options?.dedupeKey) {
        lastDedupeKeyRef.current = options.dedupeKey;
      }

      lastTextRef.current = trimmed;
      lastSpokenAtRef.current = now;
      setLastSpokenText(trimmed);

      if (isMuted || !speechSupported) {
        isSpeakingRef.current = false;
        setIsSpeaking(false);
        return;
      }

      if (options?.userInitiated) {
        hasUserGestureRef.current = true;
        setHasUserGesture(true);
      }

      performUtterance(trimmed, priority, !options?.userInitiated);
    },
    [isMuted, performUtterance, speechSupported],
  );

  const replay = useCallback(() => {
    if (!lastTextRef.current) {
      return;
    }
    speak(lastTextRef.current, { userInitiated: true, priority: 'high' });
  }, [speak]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MUTE_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      if (next) {
        clearAutoplayTimer();
        queuedAutoplayRef.current = null;
        if (speechSupported) {
          window.speechSynthesis.cancel();
        }
        isSpeakingRef.current = false;
        setIsSpeaking(false);
      }
      return next;
    });
  }, [clearAutoplayTimer, speechSupported]);

  return {
    speechSupported,
    isSpeaking,
    isMuted,
    hasUserGesture,
    selectedVoiceName,
    lastSpokenText,
    speak,
    stop,
    replay,
    toggleMute,
  };
}
