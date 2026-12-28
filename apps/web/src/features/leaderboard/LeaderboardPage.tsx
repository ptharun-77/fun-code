import { Badge, Card } from '@fun-code/ui';
import { Award, Search, Trophy } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { getWebEnv } from '../../lib/env';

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

interface LeaderboardApiResponse {
  scope: string;
  timeframe: string;
  version: number;
  source: 'redis' | 'firestore_snapshot';
  entries: Array<{
    rank: number;
    userId: string;
    displayName: string;
    collegeName?: string;
    score: number;
  }>;
  nextCursor: string | null;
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
  tenantId?: string;
  accessToken?: string;
  currentUserId?: string;
}

function getRankBadge(rank: number): ReactElement {
  if (rank === 1) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-amber-300 bg-amber-100 text-xs font-bold text-amber-600">
        <Trophy className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-300 bg-slate-200 text-xs font-bold text-slate-700">
        <Award className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-orange-300 bg-orange-100 text-xs font-bold text-orange-700">
        <Award className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-fc-canvas text-xs font-bold text-slate-600">
      {rank}
    </span>
  );
}

export function LeaderboardPage({
  rows,
  tenantId,
  accessToken,
  currentUserId,
}: LeaderboardPageProps): ReactElement {
  const [scope, setScope] = useState<LeaderboardScope>('Global');
  const [timeframe, setTimeframe] = useState<LeaderboardTimeframe>('all');
  const [collegeFilter, setCollegeFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [liveRows, setLiveRows] = useState<LeaderboardRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<string>('demo');

  const isLiveMode = Boolean(tenantId && accessToken && !rows);

  useEffect(() => {
    if (!tenantId || !accessToken || rows) {
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({ timeframe });
    if (collegeFilter !== 'ALL') {
      params.set('collegeId', collegeFilter);
    }
    if (search.trim()) {
      params.set('search', search.trim());
    }

    setIsLoading(true);
    setErrorMessage(null);

    const url = `${getWebEnv().apiBaseUrl}/api/v1/leaderboards/${encodeURIComponent(scope.toLowerCase())}?${params.toString()}`;
    void fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'x-tenant-id': tenantId,
      },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to load ${scope} leaderboard (HTTP ${res.status}).`);
        }
        return (await res.json()) as LeaderboardApiResponse;
      })
      .then((data) => {
        setDataSource(data.source);
        setLiveRows(
          data.entries.map((e) => ({
            rank: e.rank,
            userId: e.userId,
            displayName: e.displayName,
            college: e.collegeName ?? '—',
            score: e.score,
            isCurrentUser: Boolean(currentUserId && e.userId === currentUserId),
          })),
        );
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLiveRows([]);
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to fetch leaderboard rankings.',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [tenantId, accessToken, rows, scope, timeframe, collegeFilter, search, currentUserId]);

  const effectiveRows = isLiveMode
    ? liveRows
    : (rows ?? DEMO_ROWS).filter((row) => {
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

  const isDemoMode = !isLiveMode && !rows;

  return (
    <main className="relative min-h-screen bg-fc-canvas p-4 md:p-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Leaderboard</h1>
            <p className="text-sm text-slate-500">
              {isDemoMode
                ? 'Demo preview showing sample ranking data (not live Redis feed).'
                : `Live ${scope} rankings (${dataSource}).`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isDemoMode && <Badge variant="warning">Demo Data</Badge>}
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
                  onClick={() => {
                    setScope(tab);
                  }}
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
                onChange={(e) => {
                  setTimeframe(e.target.value as LeaderboardTimeframe);
                }}
                className="rounded-xl border border-fc-border bg-fc-canvas px-3 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Time</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>

              <input
                type="text"
                aria-label="College filter"
                value={collegeFilter === 'ALL' ? '' : collegeFilter}
                onChange={(e) => {
                  setCollegeFilter(e.target.value.trim() || 'ALL');
                }}
                placeholder="Filter college ID..."
                className="rounded-xl border border-fc-border bg-fc-canvas px-3 py-1.5 text-xs text-slate-700 placeholder:text-slate-400 focus:border-fc-primary focus:outline-none"
              />

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                  }}
                  placeholder="Search learner..."
                  className="rounded-xl border border-fc-border bg-fc-canvas py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-fc-primary focus:outline-none"
                />
              </div>
            </div>
          </div>
        </Card>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-fc-danger"
          >
            {errorMessage}
          </div>
        )}

        {/* Ranked Table */}
        <Card className="overflow-hidden p-0">
          {isLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Loading {scope} leaderboard...
            </div>
          ) : effectiveRows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No leaderboard entries found for {scope}.
            </div>
          ) : (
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
                  {effectiveRows.map((row) => (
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
          )}
        </Card>
      </div>

      {/* Cute Yellow Mascot (bottom-left) */}
      <div
        className="fixed bottom-4 left-4 hidden h-12 w-12 items-center justify-center rounded-2xl border-2 border-amber-300 bg-amber-100 shadow-md sm:flex"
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
