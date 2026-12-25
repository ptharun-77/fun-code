import { Badge, Card } from '@fun-code/ui';
import { Award, Search, Trophy } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';

export type LeaderboardScope = 'Global' | 'College' | 'Department' | 'Batch';
export type LeaderboardTimeframe = 'all' | 'weekly' | 'monthly';

export interface LeaderboardRow {
  rank: number;
  userId: string;
  displayName: string;
  college: string;
  score: number;
  isCurrentUser?: boolean;
}

const SCOPES: readonly LeaderboardScope[] = [
  'Global',
  'College',
  'Department',
  'Batch',
];

const DEMO_ROWS: readonly LeaderboardRow[] = [
  { rank: 1, userId: 'u1', displayName: 'Vandana K.', college: 'FUN CODE Institute', score: 2450 },
  { rank: 2, userId: 'u2', displayName: 'P. Tharun', college: 'FUN CODE Institute', score: 2310 },
  { rank: 3, userId: 'u3', displayName: 'Sabarigiri R.', college: 'Apex Engineering', score: 2180 },
  { rank: 4, userId: 'u4', displayName: 'Adhiraj (You)', college: 'FUN CODE Institute', score: 2095, isCurrentUser: true },
  { rank: 5, userId: 'u5', displayName: 'Meera S.', college: 'Apex Engineering', score: 1960 },
];

export interface LeaderboardPageProps {
  rows?: readonly LeaderboardRow[];
}

function getRankBadge(rank: number): ReactElement {
  if (rank === 1) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-100 text-amber-600 font-bold text-xs border border-amber-300">
        <Trophy className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-slate-700 font-bold text-xs border border-slate-300">
        <Award className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-orange-100 text-orange-700 font-bold text-xs border border-orange-300">
        <Award className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-fc-canvas text-slate-600 font-bold text-xs">
      {rank}
    </span>
  );
}

export function LeaderboardPage({
  rows = DEMO_ROWS,
}: LeaderboardPageProps): ReactElement {
  const [scope, setScope] = useState<LeaderboardScope>('Global');
  const [timeframe, setTimeframe] = useState<LeaderboardTimeframe>('all');
  const [collegeFilter, setCollegeFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const colleges = useMemo(
    () => Array.from(new Set(rows.map((r) => r.college))),
    [rows],
  );

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (collegeFilter !== 'ALL' && row.college !== collegeFilter) return false;
      if (
        search.trim() &&
        !row.displayName.toLowerCase().includes(search.toLowerCase()) &&
        !row.college.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [rows, collegeFilter, search]);

  return (
    <main className="relative min-h-screen bg-fc-canvas p-4 md:p-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Leaderboard</h1>
            <p className="text-sm text-slate-500">
              {rows === DEMO_ROWS
                ? 'Demo preview showing sample ranking data (not live Redis feed).'
                : 'Real-time rankings powered by Redis Sorted Sets & delta updates.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {rows === DEMO_ROWS && (
              <Badge variant="warning">Demo Data</Badge>
            )}
            <Badge variant="indigo">
              {scope} • {timeframe.toUpperCase()}
            </Badge>
          </div>
        </header>

        {/* Scope Tabs + Filters */}
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Leaderboard scope">
              {SCOPES.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={scope === tab}
                  onClick={() => { setScope(tab); }}
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    scope === tab
                      ? 'bg-fc-primary text-white shadow-sm'
                      : 'bg-fc-primary-soft text-fc-primary hover:opacity-90'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Timeframe filter"
                value={timeframe}
                onChange={(e) => { setTimeframe(e.target.value as LeaderboardTimeframe); }}
                className="rounded-xl border border-fc-border bg-fc-canvas px-3 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Time</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>

              <select
                aria-label="College filter"
                value={collegeFilter}
                onChange={(e) => { setCollegeFilter(e.target.value); }}
                className="rounded-xl border border-fc-border bg-fc-canvas px-3 py-1.5 text-xs text-slate-700"
              >
                <option value="ALL">All Colleges</option>
                {colleges.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); }}
                  placeholder="Search learner..."
                  className="rounded-xl border border-fc-border bg-fc-canvas pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-fc-primary focus:outline-none"
                />
              </div>
            </div>
          </div>
        </Card>

        {/* Ranked Table */}
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-fc-border bg-fc-canvas text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Rank</th>
                  <th className="px-5 py-3">Learner</th>
                  <th className="px-5 py-3">College</th>
                  <th className="px-5 py-3 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-fc-border">
                {filteredRows.map((row) => (
                  <tr
                    key={row.userId}
                    data-current-user={row.isCurrentUser ? 'true' : 'false'}
                    className={
                      row.isCurrentUser
                        ? 'bg-fc-primary-soft/80 font-semibold'
                        : 'bg-white hover:bg-fc-canvas/60'
                    }
                  >
                    <td className="px-5 py-3.5">{getRankBadge(row.rank)}</td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-fc-primary text-xs font-bold text-white">
                          {row.displayName.charAt(0).toUpperCase()}
                        </span>
                        <span className="text-slate-900">{row.displayName}</span>
                        {row.isCurrentUser && <Badge variant="indigo">You</Badge>}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">{row.college}</td>
                    <td
                      className="px-5 py-3.5 text-right font-mono font-bold"
                      style={{ color: '#6C5CE7' }}
                    >
                      {row.score.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Cute Yellow Mascot (bottom-left) */}
      <div
        className="fixed bottom-4 left-4 hidden sm:flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 border-2 border-amber-300 shadow-md"
        aria-label="Leaderboard mascot"
      >
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
          <circle cx="16" cy="16" r="12" fill="#FFB800" />
          <circle cx="12" cy="14" r="1.8" fill="#1E293B" />
          <circle cx="20" cy="14" r="1.8" fill="#1E293B" />
          <path d="M12 19.5C13.5 21.5 18.5 21.5 20 19.5" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
    </main>
  );
}
