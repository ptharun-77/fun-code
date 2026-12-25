import { useCallback, useState } from 'react';
import type {
  LearningPasteSignal,
  PasteBucket,
  WorkspaceTaskMode,
} from './types';

/**
 * Classifies inserted character count into coarse SRS §9.4 buckets.
 * Raw pasted text is never stored or transmitted.
 */
export function classifyPasteBucket(charCount: number): PasteBucket {
  if (charCount > 200) {
    return 'LARGE';
  }
  if (charCount >= 50) {
    return 'MEDIUM';
  }
  return 'SMALL';
}

export interface UseLearningSignalsOptions {
  problemId: string;
  taskMode?: WorkspaceTaskMode;
}

export interface UseLearningSignalsResult {
  lastSignal: LearningPasteSignal | null;
  showCoachingPrompt: boolean;
  recordPasteLength: (insertedCharCount: number) => LearningPasteSignal;
  dismissCoachingPrompt: () => void;
}

export function useLearningSignals({
  problemId,
  taskMode = 'PRACTICE',
}: UseLearningSignalsOptions): UseLearningSignalsResult {
  const [lastSignal, setLastSignal] = useState<LearningPasteSignal | null>(null);
  const [showCoachingPrompt, setShowCoachingPrompt] = useState(false);

  const recordPasteLength = useCallback(
    (insertedCharCount: number): LearningPasteSignal => {
      const bucket = classifyPasteBucket(insertedCharCount);
      const signal: LearningPasteSignal = {
        bucket,
        timestamp: new Date().toISOString(),
        problemId,
        taskMode,
      };
      setLastSignal(signal);

      // Gentle coaching prompt triggers only in Practice mode on LARGE (>200 chars) pastes.
      if (taskMode === 'PRACTICE' && bucket === 'LARGE') {
        setShowCoachingPrompt(true);
      }

      return signal;
    },
    [problemId, taskMode],
  );

  const dismissCoachingPrompt = useCallback(() => {
    setShowCoachingPrompt(false);
  }, []);

  return {
    lastSignal,
    showCoachingPrompt,
    recordPasteLength,
    dismissCoachingPrompt,
  };
}
