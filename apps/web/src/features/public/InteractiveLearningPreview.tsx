import { Badge, Button } from '@fun-code/ui';
import { ArrowRight, CheckCircle2, RotateCcw, Search } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';

const SORTED_ARRAY = [4, 8, 12, 16, 23, 31, 42, 56] as const;
const TARGET_CHOICES = [23, 16, 99] as const;

interface BinarySearchStep {
  low: number;
  high: number;
  mid: number;
  status: 'searching' | 'found' | 'not_found';
  explanation: string;
}

function buildBinarySearchSteps(target: number): BinarySearchStep[] {
  const steps: BinarySearchStep[] = [];
  let low = 0;
  let high = SORTED_ARRAY.length - 1;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const midVal = SORTED_ARRAY[mid];
    if (midVal === undefined) {
      break;
    }

    if (midVal === target) {
      steps.push({
        low,
        high,
        mid,
        status: 'found',
        explanation: `arr[${mid}] == ${target}. Target found at index ${mid}!`,
      });
      return steps;
    }

    if (midVal < target) {
      steps.push({
        low,
        high,
        mid,
        status: 'searching',
        explanation: `arr[${mid}] = ${midVal} < ${target}, so discard indices 0..${mid} and move low to ${mid + 1}.`,
      });
      low = mid + 1;
    } else {
      steps.push({
        low,
        high,
        mid,
        status: 'searching',
        explanation: `arr[${mid}] = ${midVal} > ${target}, so discard indices ${mid}..${high} and move high to ${mid - 1}.`,
      });
      high = mid - 1;
    }
  }

  steps.push({
    low,
    high,
    mid: -1,
    status: 'not_found',
    explanation: `Search range is empty (low ${low} > high ${high}). ${target} is not in the array.`,
  });
  return steps;
}

export function InteractiveLearningPreview(): ReactElement {
  const [target, setTarget] = useState<number>(23);
  const [stepIndex, setStepIndex] = useState<number>(0);

  const steps = useMemo(() => buildBinarySearchSteps(target), [target]);
  const currentStep = steps[stepIndex] ??
    steps[0] ?? {
      low: 0,
      high: SORTED_ARRAY.length - 1,
      mid: 0,
      status: 'searching' as const,
      explanation: '',
    };
  const isFinished = stepIndex >= steps.length - 1;

  const handleSelectTarget = (nextTarget: number): void => {
    setTarget(nextTarget);
    setStepIndex(0);
  };

  return (
    <section
      aria-labelledby="interactive-preview-heading"
      className="bg-gradient-to-b from-[#120D28] via-[#160F30] to-[#140E2C] py-20 text-[#F6F2FF] sm:py-24"
    >
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left Side: Concept Explanation & Topic Selection */}
          <div className="space-y-6 lg:col-span-5">
            <div className="space-y-2">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.26em] text-fuchsia-300">
                Interactive Concept Preview
              </p>
              <h2
                id="interactive-preview-heading"
                className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl"
              >
                See how algorithms work before you code
              </h2>
            </div>

            <p className="text-sm leading-relaxed text-violet-100/85 sm:text-base">
              Step through <strong className="text-white">Binary Search</strong>{' '}
              on a sorted array. Notice how each comparison halves the active
              search window to achieve{' '}
              <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-fuchsia-200">
                O(log n)
              </code>{' '}
              lookup time.
            </p>

            <div className="space-y-2">
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-violet-200/80">
                Choose Search Target
              </p>
              <div className="flex flex-wrap gap-2">
                {TARGET_CHOICES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      handleSelectTarget(value);
                    }}
                    aria-pressed={target === value}
                    className={`rounded-xl border px-3.5 py-2 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      target === value
                        ? 'border-violet-400 bg-violet-600 text-white'
                        : 'border-white/15 bg-[#171033]/85 text-violet-100 hover:border-violet-400/50 hover:bg-[#231747]'
                    }`}
                  >
                    target = {value}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs text-violet-200/75">
              Illustrative frontend concept walkthrough. Live submissions execute
              in isolated Docker judge containers inside the Coding Workspace.
            </p>
          </div>

          {/* Right Side: Interactive Binary Search Demonstration */}
          <div className="lg:col-span-7">
            <div className="space-y-6 rounded-3xl border-2 border-[#6B4FD1]/75 bg-[#171033]/92 p-6 shadow-[0_28px_70px_-20px_rgba(109,40,217,0.5)] backdrop-blur-md sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
                <div className="flex items-center gap-2 font-mono text-xs font-semibold text-white">
                  <Search aria-hidden="true" className="h-4 w-4 text-fuchsia-300" />
                  <span>Binary Search · Target: {target}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    variant="indigo"
                    className="border-violet-300/30 bg-violet-500/20 text-violet-100"
                  >
                    Step {stepIndex + 1} / {steps.length}
                  </Badge>
                  {currentStep.status === 'found' ? (
                    <Badge variant="success">
                      <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                      Found
                    </Badge>
                  ) : currentStep.status === 'not_found' ? (
                    <Badge variant="danger">Not Found</Badge>
                  ) : (
                    <Badge variant="warning">Searching</Badge>
                  )}
                </div>
              </div>

              {/* Array Cells */}
              <div
                aria-label="Sorted array visualization"
                className="grid grid-cols-4 gap-2.5 sm:grid-cols-8"
              >
                {SORTED_ARRAY.map((val, idx) => {
                  const inRange =
                    currentStep.status !== 'not_found' &&
                    idx >= currentStep.low &&
                    idx <= currentStep.high;
                  const isMid = idx === currentStep.mid;
                  const isFound = isMid && currentStep.status === 'found';

                  let cellStyle =
                    'border-white/10 bg-[#0E0A1F]/65 text-violet-300/45';
                  if (isFound) {
                    cellStyle =
                      'border-emerald-400 bg-emerald-500/20 text-emerald-200 ring-2 ring-emerald-400/40';
                  } else if (isMid) {
                    cellStyle =
                      'border-amber-400 bg-amber-500/20 text-amber-200 ring-2 ring-amber-400/40';
                  } else if (inRange) {
                    cellStyle =
                      'border-violet-400/50 bg-violet-600/25 text-white';
                  }

                  return (
                    <div key={idx} className="flex flex-col items-center gap-1">
                      <div
                        className={`flex h-12 w-full items-center justify-center rounded-xl border font-mono text-sm font-bold transition-all duration-200 ${cellStyle}`}
                      >
                        {val}
                      </div>
                      <span className="font-mono text-[10px] text-violet-200/75">
                        [{idx}]
                        {isMid ? ' mid' : ''}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Step State & Explanation */}
              <div
                aria-live="polite"
                className="space-y-2 rounded-2xl border border-white/10 bg-[#0E0A1F]/80 p-4"
              >
                <div className="flex flex-wrap gap-3 font-mono text-xs text-violet-200/85">
                  <span>low = {currentStep.low}</span>
                  <span>high = {currentStep.high}</span>
                  <span>
                    mid = {currentStep.mid >= 0 ? currentStep.mid : '—'}
                  </span>
                </div>
                <p className="text-sm font-medium text-white">
                  {currentStep.explanation}
                </p>
              </div>

              {/* Step Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="border-white/25 bg-white/10 text-white hover:bg-white/20"
                  leftIcon={<RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setStepIndex(0);
                  }}
                >
                  Reset
                </Button>

                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={isFinished}
                  className="bg-violet-600 text-white hover:bg-violet-500"
                  rightIcon={<ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setStepIndex((prev) => Math.min(steps.length - 1, prev + 1));
                  }}
                >
                  {isFinished ? 'Completed' : 'Next Step'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
