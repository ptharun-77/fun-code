import { Badge, Button, Card } from '@fun-code/ui';
import { CalendarClock, Trophy } from 'lucide-react';
import { type ReactElement, useState } from 'react';

export interface ContestListItem {
  id: string;
  title: string;
  scope: 'GLOBAL' | 'COLLEGE' | 'DEPARTMENT' | 'BATCH' | 'PRIVATE';
  durationMinutes: number;
  status: 'SCHEDULED' | 'LIVE' | 'FINALIZED';
  startLabel: string;
}

const DEMO_CONTESTS: readonly ContestListItem[] = [
  {
    id: 'c1',
    title: 'Weekly Algo Sprint #12',
    scope: 'GLOBAL',
    durationMinutes: 90,
    status: 'LIVE',
    startLabel: 'Ends in 42 min',
  },
  {
    id: 'c2',
    title: 'CSE Semester Challenge',
    scope: 'COLLEGE',
    durationMinutes: 120,
    status: 'SCHEDULED',
    startLabel: 'Tomorrow, 6:00 PM',
  },
];

export function ContestsPage(): ReactElement {
  const [registeredIds, setRegisteredIds] = useState<string[]>([]);

  function toggleRegister(id: string): void {
    setRegisteredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }

  return (
    <main className="min-h-screen bg-fc-canvas p-4 md:p-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">Contests</h1>
          <p className="text-sm text-slate-500">
            Compete in global and campus coding contests with live rankings.
          </p>
        </header>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {DEMO_CONTESTS.map((contest) => {
            const isRegistered = registeredIds.includes(contest.id);
            return (
              <Card key={contest.id} className="space-y-3 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trophy className="h-5 w-5 text-fc-primary" />
                    <h2 className="text-base font-bold text-slate-900">
                      {contest.title}
                    </h2>
                  </div>
                  <Badge
                    variant={
                      contest.status === 'LIVE'
                        ? 'success'
                        : contest.status === 'SCHEDULED'
                          ? 'indigo'
                          : 'sky'
                    }
                  >
                    {contest.status}
                  </Badge>
                </div>

                <p className="flex items-center gap-1.5 text-xs text-slate-500">
                  <CalendarClock className="h-3.5 w-3.5" />
                  {contest.startLabel} • {contest.durationMinutes} min •{' '}
                  {contest.scope}
                </p>

                <Button
                  variant={isRegistered ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={isRegistered}
                  onClick={() => { toggleRegister(contest.id); }}
                >
                  {isRegistered ? 'Registered' : 'Register'}
                </Button>
              </Card>
            );
          })}
        </div>
      </div>
    </main>
  );
}
