import { Badge, Button, Card } from '@fun-code/ui';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import type { VisualizationPayload } from './aiCoach.types';
import { CoachAvatar } from './CoachAvatar';

export interface AlgorithmVisualizerProps {
  payload: VisualizationPayload;
}

export function AlgorithmVisualizer({
  payload,
}: AlgorithmVisualizerProps): ReactElement {
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const steps = payload.steps;
  const maxIndex = Math.max(0, steps.length - 1);
  const currentStep = steps[Math.min(stepIndex, maxIndex)];

  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      setStepIndex((prev) => {
        if (prev >= maxIndex) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1200);
    return () => { window.clearInterval(timer); };
  }, [isPlaying, maxIndex]);

  if (!currentStep) {
    return <div />;
  }

  const highlightSet = new Set(currentStep.highlights ?? []);

  return (
    <Card className="mt-3 border-fc-border bg-fc-canvas p-4 shadow-none">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CoachAvatar size={28} />
          <div>
            <h4 className="text-sm font-bold text-slate-900">{payload.title}</h4>
            <p className="text-xs text-slate-500">
              Step {currentStep.stepNumber} of {steps.length}
            </p>
          </div>
        </div>
        <Badge variant="indigo">{payload.type}</Badge>
      </div>

      {currentStep.array && currentStep.array.length > 0 && (
        <div className="my-4 flex flex-wrap items-end justify-center gap-3">
          {currentStep.array.map((value, idx) => {
            const activePointers = (currentStep.pointers ?? []).filter(
              (p) => p.index === idx,
            );
            const isHighlighted = highlightSet.has(idx);

            return (
              <div key={idx} className="flex flex-col items-center gap-1">
                <div className="flex min-h-[20px] gap-1">
                  {activePointers.map((pointer) => (
                    <Badge key={pointer.name} variant="sky">
                      {pointer.name}={pointer.index}
                    </Badge>
                  ))}
                </div>
                <div
                  data-testid={`viz-cell-${idx}`}
                  data-highlighted={isHighlighted ? 'true' : 'false'}
                  className={`flex h-12 w-12 items-center justify-center rounded-xl border-2 font-mono text-base font-bold transition-all ${
                    isHighlighted
                      ? 'border-fc-primary bg-fc-primary text-white shadow-md scale-105'
                      : 'border-fc-border bg-white text-slate-800'
                  }`}
                >
                  {String(value)}
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  [{idx}]
                </span>
              </div>
            );
          })}
        </div>
      )}

      <p className="mb-3 rounded-xl bg-white border border-fc-border px-3 py-2 text-xs text-slate-700">
        {currentStep.description}
      </p>

      {currentStep.variables && Object.keys(currentStep.variables).length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {Object.entries(currentStep.variables).map(([key, val]) => (
            <span
              key={key}
              className="rounded-lg bg-fc-primary-soft px-2 py-1 font-mono text-[11px] text-fc-primary"
            >
              {key}: <strong>{String(val)}</strong>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setIsPlaying(false);
              setStepIndex((prev) => Math.max(0, prev - 1));
            }}
            disabled={stepIndex <= 0}
            aria-label="Step Back"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Step Back
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              if (stepIndex >= maxIndex) {
                setStepIndex(0);
              }
              setIsPlaying((prev) => !prev);
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Play
              </>
            )}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setIsPlaying(false);
              setStepIndex((prev) => Math.min(maxIndex, prev + 1));
            }}
            disabled={stepIndex >= maxIndex}
            aria-label="Step Forward"
          >
            Step Forward
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setIsPlaying(false);
            setStepIndex(0);
          }}
          aria-label="Reset visualization"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset
        </Button>
      </div>
    </Card>
  );
}
