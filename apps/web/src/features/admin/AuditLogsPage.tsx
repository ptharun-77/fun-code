import type { AuditLog } from '@fun-code/contracts';
import { Badge, Button, Card } from '@fun-code/ui';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, RotateCcw, Search } from 'lucide-react';
import { type ReactElement, useMemo, useState } from 'react';
import { AppShell } from '../../components/AppShell';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { isGlobalAdminRole, resolveActiveTenantId } from '../../lib/apiClient';
import { downloadCsvFile, rowsToCsv } from '../../lib/csv';
import { listAuditLogs, SAMPLE_AUDIT_LOGS_PREVIEW } from './adminApi';

export function AuditLogsPage(): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const { toast } = useToast();
  const globalAdmin = isGlobalAdminRole(user);
  const defaultTenantId = resolveActiveTenantId(user, memberships);

  const [tenantFilter, setTenantFilter] = useState<string>(
    globalAdmin ? '' : (defaultTenantId ?? ''),
  );
  const [actionFilter, setActionFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [limit, setLimit] = useState(20);
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [sampleMode, setSampleMode] = useState(false);

  const activeCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  const logsQuery = useQuery({
    queryKey: ['audit-logs', tenantFilter, activeCursor, limit],
    queryFn: () =>
      listAuditLogs(
        {
          tenantId: tenantFilter.trim() || undefined,
          cursor: activeCursor,
          limit,
        },
        firebaseUser,
      ),
    enabled: Boolean(firebaseUser) && !sampleMode,
    retry: false,
  });

  const items: AuditLog[] = useMemo(
    () =>
      sampleMode ? SAMPLE_AUDIT_LOGS_PREVIEW : (logsQuery.data?.items ?? []),
    [logsQuery.data, sampleMode],
  );

  const filteredItems = useMemo(() => {
    const actionQ = actionFilter.trim().toLowerCase();
    const searchQ = searchQuery.trim().toLowerCase();
    return items.filter((entry) => {
      if (actionQ && !entry.action.toLowerCase().includes(actionQ)) {
        return false;
      }
      if (!searchQ) {
        return true;
      }
      return (
        entry.actorId.toLowerCase().includes(searchQ) ||
        entry.targetType.toLowerCase().includes(searchQ) ||
        entry.targetId.toLowerCase().includes(searchQ) ||
        entry.tenantId.toLowerCase().includes(searchQ)
      );
    });
  }, [actionFilter, items, searchQuery]);

  const handleExportCsv = (): void => {
    const csv = rowsToCsv(
      [
        'id',
        'occurredAt',
        'tenantId',
        'actorId',
        'actorRole',
        'action',
        'targetType',
        'targetId',
        'changes',
      ],
      filteredItems.map((entry) => [
        entry.id,
        entry.occurredAt,
        entry.tenantId,
        entry.actorId,
        entry.actorRole,
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.changes ? JSON.stringify(entry.changes) : '',
      ]),
    );
    downloadCsvFile('security-audit-logs.csv', csv);
    toast({
      variant: 'success',
      title: 'Audit Logs Exported',
      description: `Exported ${filteredItems.length} audit records safely as CSV.`,
    });
  };

  return (
    <AppShell
      title="Security Audit Logs"
      subtitle="Immutable append-only audit trail with cursor pagination and formula-safe CSV export"
      headerActions={
        <Button variant="secondary" size="sm" onClick={handleExportCsv}>
          <Download className="h-3.5 w-3.5" />
          <span>Export CSV</span>
        </Button>
      }
    >
      {logsQuery.error && !sampleMode && (
        <Card className="border-amber-200 bg-amber-50/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-amber-900">
              {logsQuery.error instanceof Error
                ? logsQuery.error.message
                : 'Unable to load audit logs from API.'}
            </p>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setSampleMode(true);
              }}
            >
              Load Sample Audit Trail
            </Button>
          </div>
        </Card>
      )}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-52">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
              }}
              placeholder="Search actor ID, target ID, or target type..."
              className="w-full rounded-xl border border-fc-border bg-white pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <input
            type="text"
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
            }}
            placeholder="Filter action (e.g. TENANT_CREATED)"
            className="rounded-xl border border-fc-border bg-white px-3 py-2 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
          />
          {globalAdmin && (
            <input
              type="text"
              value={tenantFilter}
              onChange={(e) => {
                setTenantFilter(e.target.value);
                setCursorStack([]);
              }}
              placeholder="Tenant ID (all if empty)"
              className="rounded-xl border border-fc-border bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          )}
          <select
            aria-label="Rows per page"
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setCursorStack([]);
            }}
            className="rounded-xl border border-fc-border bg-white px-3 py-2 text-xs text-slate-700"
          >
            <option value={10}>10 / page</option>
            <option value={20}>20 / page</option>
            <option value={50}>50 / page</option>
          </select>
        </div>

        <div className="overflow-x-auto border border-fc-border rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-fc-canvas text-slate-500 border-b border-fc-border">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">Timestamp</th>
                <th className="px-3.5 py-2.5 font-semibold">Action</th>
                <th className="px-3.5 py-2.5 font-semibold">Actor</th>
                <th className="px-3.5 py-2.5 font-semibold">Target</th>
                <th className="px-3.5 py-2.5 font-semibold">Tenant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-fc-border">
              {filteredItems.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-slate-400"
                  >
                    {logsQuery.isLoading
                      ? 'Loading audit trail...'
                      : 'No audit events match your filter.'}
                  </td>
                </tr>
              ) : (
                filteredItems.map((entry) => (
                  <tr key={entry.id} className="hover:bg-fc-canvas/60">
                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(entry.occurredAt).toLocaleString()}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <Badge variant="indigo">{entry.action}</Badge>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span className="font-semibold text-slate-900">
                        {entry.actorId}
                      </span>{' '}
                      <span className="text-slate-500">({entry.actorRole})</span>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-700">
                      {entry.targetType}:{entry.targetId}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-600">
                      {entry.tenantId}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between pt-1 text-xs text-slate-500">
          <span>
            Showing {filteredItems.length} event(s) · Page{' '}
            {cursorStack.length + 1}
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={cursorStack.length === 0}
              onClick={() => {
                setCursorStack([]);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>First Page</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!logsQuery.data?.hasMore || !logsQuery.data.nextCursor}
              onClick={() => {
                const next = logsQuery.data?.nextCursor;
                if (next) {
                  setCursorStack((prev) => [...prev, next]);
                }
              }}
            >
              <span>Next Page</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>
    </AppShell>
  );
}

export default AuditLogsPage;
