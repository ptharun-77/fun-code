import type { ActivityEvent, Submission } from '@fun-code/contracts';
import { EmptyState } from '@fun-code/ui';
import { Calendar } from 'lucide-react';
import { type ReactElement, useMemo } from 'react';

export interface ActivityHeatmapProps {
  submissions?: readonly Submission[];
  activityEvents?: readonly ActivityEvent[];
  referenceDate?: Date;
}

interface HeatmapCell {
  dateKey: string;
  count: number;
}

function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function cellColorClass(count: number): string {
  if (count <= 0) {
    return 'bg-[#EFEAFB] border-[#E4DDF5]';
  }
  if (count === 1) {
    return 'bg-[#ECFDF5] border-[#A7F3D0]';
  }
  if (count <= 3) {
    return 'bg-[#34D399] border-[#10B981]';
  }
  if (count <= 5) {
    return 'bg-[#10B981] border-[#059669]';
  }
  return 'bg-[#047857] border-[#065F46]';
}

export function ActivityHeatmap({
  submissions = [],
  activityEvents = [],
  referenceDate,
}: ActivityHeatmapProps): ReactElement {
  const { weeks, totalCount, activeDays } = useMemo(() => {
    const countsByDay = new Map<string, number>();

    for (const sub of submissions) {
      const key = sub.createdAt.slice(0, 10);
      countsByDay.set(key, (countsByDay.get(key) ?? 0) + 1);
    }
    for (const evt of activityEvents) {
      const key = evt.occurredAt.slice(0, 10);
      countsByDay.set(key, (countsByDay.get(key) ?? 0) + 1);
    }

    const end = referenceDate ? new Date(referenceDate) : new Date();
    const totalDays = 52 * 7;
    const gridWeeks: HeatmapCell[][] = [];
    let currentWeek: HeatmapCell[] = [];
    let total = 0;
    let active = 0;

    for (let offset = totalDays - 1; offset >= 0; offset -= 1) {
      const day = new Date(
        Date.UTC(
          end.getUTCFullYear(),
          end.getUTCMonth(),
          end.getUTCDate() - offset,
        ),
      );
      const dateKey = toDateKey(day);
      const count = countsByDay.get(dateKey) ?? 0;
      total += count;
      if (count > 0) {
        active += 1;
      }

      currentWeek.push({ dateKey, count });
      if (currentWeek.length === 7) {
        gridWeeks.push(currentWeek);
        currentWeek = [];
      }
    }

    if (currentWeek.length > 0) {
      gridWeeks.push(currentWeek);
    }

    return {
      weeks: gridWeeks,
      totalCount: total,
      activeDays: active,
    };
  }, [submissions, activityEvents, referenceDate]);

  if (totalCount === 0) {
    return (
      <EmptyState
        icon={<Calendar aria-hidden="true" className="h-5 w-5" />}
        title="No recorded activity in the last 12 months"
        description="Your 52-week emerald activity heatmap will populate automatically as you submit solutions and complete labs."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fc-ink-secondary">
        <span>
          <strong className="font-semibold text-fc-ink">{totalCount}</strong>{' '}
          recorded {totalCount === 1 ? 'activity' : 'activities'} across{' '}
          <strong className="font-semibold text-fc-ink">{activeDays}</strong>{' '}
          active {activeDays === 1 ? 'day' : 'days'}
        </span>
        <div className="flex items-center gap-1.5 text-[11px] text-fc-ink-muted">
          <span>Less</span>
          <span className="h-2.5 w-2.5 rounded-sm border bg-[#EFEAFB] border-[#E4DDF5]" />
          <span className="h-2.5 w-2.5 rounded-sm border bg-[#ECFDF5] border-[#A7F3D0]" />
          <span className="h-2.5 w-2.5 rounded-sm border bg-[#34D399] border-[#10B981]" />
          <span className="h-2.5 w-2.5 rounded-sm border bg-[#10B981] border-[#059669]" />
          <span className="h-2.5 w-2.5 rounded-sm border bg-[#047857] border-[#065F46]" />
          <span>More</span>
        </div>
      </div>

      <div
        role="img"
        aria-label={`12-month activity heatmap showing ${totalCount} ${totalCount === 1 ? 'activity' : 'activities'} across ${activeDays} active ${activeDays === 1 ? 'day' : 'days'}`}
        className="overflow-x-auto pb-1"
      >
        <div className="inline-flex gap-1">
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1">
              {week.map((cell) => (
                <span
                  key={cell.dateKey}
                  title={`${cell.dateKey}: ${cell.count} ${cell.count === 1 ? 'activity' : 'activities'}`}
                  className={`h-2.5 w-2.5 rounded-[3px] border ${cellColorClass(cell.count)}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
