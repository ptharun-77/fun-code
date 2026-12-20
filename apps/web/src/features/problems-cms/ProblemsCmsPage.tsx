import {
  AccountStatus,
  DifficultyLevel,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVisibility,
  type PublicProblemSummary,
  Role,
  type TestCaseDefinition,
  type TestSuite,
} from '@fun-code/contracts';
import { Button, Card } from '@fun-code/ui';
import {
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { ProblemEditorModal } from './ProblemEditorModal';
import {
  createCmsProblem,
  deleteCmsProblem,
  fetchCmsProblemDetail,
  fetchCmsProblems,
  fetchProblemTestSuite,
  reviewCmsProblem,
  updateCmsProblem,
  upsertProblemTestSuite,
  type UpsertProblemPayload,
} from './problemsCmsApi';
import type { CmsProblemDetailResponse, ProblemEditorDraft } from './types';

const DIFFICULTY_PILL_CLASSES: Record<DifficultyLevel, string> = {
  [DifficultyLevel.EASY]:
    'bg-emerald-50 text-emerald-700 border border-emerald-200',
  [DifficultyLevel.MEDIUM]:
    'bg-amber-50 text-amber-700 border border-amber-200',
  [DifficultyLevel.HARD]:
    'bg-rose-50 text-rose-600 border border-rose-200',
};

const DIFFICULTY_LABEL: Record<DifficultyLevel, string> = {
  [DifficultyLevel.EASY]: 'Easy',
  [DifficultyLevel.MEDIUM]: 'Medium',
  [DifficultyLevel.HARD]: 'Hard',
};

const DEFAULT_TOPICS = [
  'Arrays',
  'Hash Table',
  'Linked List',
  'Strings',
  'Sliding Window',
  'Binary Search',
  'Stack',
  'Sorting',
  'Graphs',
  'SQL',
  'Database',
  'Math',
];

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function draftToCreatePayload(
  draft: ProblemEditorDraft,
): UpsertProblemPayload {
  const num = Number(draft.problemNumber);
  return {
    ...(Number.isInteger(num) && num > 0 ? { problemNumber: num } : {}),
    slug: draft.slug.trim().toLowerCase(),
    title: draft.title.trim(),
    difficulty: draft.difficulty,
    visibility: draft.visibility,
    status: ProblemStatus.DRAFT,
    tags: parseCommaList(draft.tagsInput),
    skills: parseCommaList(draft.skillsInput),
    isPublic: draft.visibility === ProblemVisibility.PUBLIC,
    version: {
      statementMarkdown: draft.statementMarkdown,
      inputFormat: draft.inputFormat,
      outputFormat: draft.outputFormat,
      constraintsMarkdown: draft.constraintsMarkdown,
      sampleTestCases: draft.sampleTestCases,
      supportedLanguages: draft.supportedLanguages,
      starterCodeByLanguage: draft.starterCodeByLanguage,
      timeLimitMs: draft.timeLimitMs,
      memoryLimitMb: draft.memoryLimitMb,
      checkerConfig: {
        type: draft.checkerMode,
        ...(draft.checkerMode === 'float'
          ? { floatTolerance: draft.floatTolerance }
          : {}),
        ...(draft.checkerMode === 'sql'
          ? { sqlSchema: draft.sqlSchema, sqlSeed: draft.sqlSeed }
          : {}),
      },
    },
  };
}

export function ProblemsCmsPage(): ReactElement {
  const { firebaseUser, user, memberships } = useAuth();
  const toast = useToast();

  const [problems, setProblems] = useState<PublicProblemSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  // Filters
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyLevel | ''>('');
  const [topicFilter, setTopicFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProblemStatus | ''>('');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'create' | 'edit'>('create');
  const [editingDetail, setEditingDetail] =
    useState<CmsProblemDetailResponse | null>(null);
  const [editingTestSuite, setEditingTestSuite] = useState<TestSuite | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [savingTestSuite, setSavingTestSuite] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingProblem, setDeletingProblem] =
    useState<PublicProblemSummary | null>(null);

  const isGlobalCmsRole =
    user?.globalRole === Role.SUPER_ADMIN ||
    user?.globalRole === Role.PLATFORM_ADMIN ||
    user?.globalRole === Role.CONTENT_REVIEWER;

  const collegeTenantId = useMemo(() => {
    if (isGlobalCmsRole) return undefined;
    const match = memberships.find(
      (m) => m.role === Role.COLLEGE_ADMIN && m.status === AccountStatus.ACTIVE,
    );
    return match?.tenantId ?? user?.defaultTenantId;
  }, [isGlobalCmsRole, memberships, user?.defaultTenantId]);

  const isCollegeAdmin = !isGlobalCmsRole && Boolean(collegeTenantId);

  const getToken = useCallback(async (): Promise<string> => {
    if (!firebaseUser) {
      throw new Error('Authentication session required');
    }
    return firebaseUser.getIdToken();
  }, [firebaseUser]);

  const loadProblems = useCallback(
    async (cursor?: string) => {
      if (!firebaseUser) {
        setLoading(false);
        return;
      }

      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }

      try {
        const token = await getToken();
        const res = await fetchCmsProblems(
          token,
          {
            cursor,
            limit: 50,
            difficulty: difficultyFilter,
            topic: topicFilter,
            status: statusFilter,
            search: searchQuery,
          },
          collegeTenantId,
        );

        setProblems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
      } catch (err: unknown) {
        toast.error(
          'Failed to load problems',
          err instanceof Error ? err.message : 'Unexpected error',
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      firebaseUser,
      getToken,
      difficultyFilter,
      topicFilter,
      statusFilter,
      searchQuery,
      collegeTenantId,
      toast,
    ],
  );

  useEffect(() => {
    void loadProblems();
  }, [loadProblems]);

  const topicOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_TOPICS);
    for (const p of problems) {
      for (const tag of p.tags) {
        set.add(tag);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [problems]);

  const openCreateModal = (): void => {
    setEditorMode('create');
    setEditingDetail(null);
    setEditingTestSuite(null);
    setEditorOpen(true);
  };

  const openEditModal = async (problem: PublicProblemSummary): Promise<void> => {
    try {
      const token = await getToken();
      const detail = await fetchCmsProblemDetail(
        token,
        problem.id,
        collegeTenantId,
      );
      const targetVersionId =
        detail.draftVersion?.id ?? detail.activeVersion?.id;
      const suite = await fetchProblemTestSuite(
        token,
        problem.id,
        targetVersionId,
        collegeTenantId,
      ).catch(() => null);

      setEditorMode('edit');
      setEditingDetail(detail);
      setEditingTestSuite(suite);
      setEditorOpen(true);
    } catch (err: unknown) {
      toast.error(
        'Could not open problem editor',
        err instanceof Error ? err.message : 'Unexpected error',
      );
    }
  };

  const handleSaveProblem = async (draft: ProblemEditorDraft): Promise<void> => {
    setSaving(true);
    try {
      const token = await getToken();
      const payload = draftToCreatePayload(draft);

      if (editorMode === 'create') {
        const created = await createCmsProblem(token, payload, collegeTenantId);
        const createdVersionId =
          created.draftVersion?.id ?? created.activeVersion?.id;
        if (draft.testCases.length > 0 && createdVersionId) {
          await upsertProblemTestSuite(
            token,
            created.problem.id,
            {
              problemVersionId: createdVersionId,
              testCases: draft.testCases,
              privateEditorialMarkdown: draft.privateEditorialMarkdown,
            },
            collegeTenantId,
          );
        }
        toast.success('Problem created', `${created.problem.title} saved as draft.`);
        setEditorOpen(false);
      } else if (draft.id) {
        const updated = await updateCmsProblem(
          token,
          draft.id,
          {
            problemNumber: payload.problemNumber,
            slug: payload.slug,
            title: payload.title,
            difficulty: payload.difficulty,
            visibility: payload.visibility,
            tags: payload.tags,
            skills: payload.skills,
            isPublic: payload.isPublic,
            version: payload.version,
          },
          collegeTenantId,
        );
        setEditingDetail(updated);
        toast.success(
          'Problem updated',
          updated.draftVersion
            ? `Saved draft version v${updated.draftVersion.versionNumber}.`
            : 'Changes saved.',
        );
      }

      await loadProblems();
    } catch (err: unknown) {
      toast.error(
        'Save failed',
        err instanceof Error ? err.message : 'Could not save problem',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTestSuite = async (
    problemId: string,
    versionId: string | undefined,
    testCases: TestCaseDefinition[],
    privateEditorialMarkdown: string,
  ): Promise<void> => {
    setSavingTestSuite(true);
    try {
      const token = await getToken();
      const saved = await upsertProblemTestSuite(
        token,
        problemId,
        {
          problemVersionId: versionId,
          testCases,
          privateEditorialMarkdown,
        },
        collegeTenantId,
      );
      setEditingTestSuite(saved);
      toast.success(
        'Hidden test vault updated',
        `${saved.testCases.length} test cases saved securely.`,
      );
    } catch (err: unknown) {
      toast.error(
        'Failed to save test vault',
        err instanceof Error ? err.message : 'Unexpected error',
      );
    } finally {
      setSavingTestSuite(false);
    }
  };

  const handleSubmitForReview = async (
    problemId: string,
    draft: ProblemEditorDraft,
  ): Promise<void> => {
    setReviewing(true);
    try {
      const token = await getToken();
      const payload = draftToCreatePayload(draft);
      const updated = await updateCmsProblem(
        token,
        problemId,
        {
          status: ProblemStatus.IN_REVIEW,
          version: payload.version,
        },
        collegeTenantId,
      );
      setEditingDetail(updated);
      toast.info('Submitted for review', `${updated.problem.title} is now in review.`);
      await loadProblems();
    } catch (err: unknown) {
      toast.error(
        'Could not submit for review',
        err instanceof Error ? err.message : 'Unexpected error',
      );
    } finally {
      setReviewing(false);
    }
  };

  const handleReviewAction = async (
    problemId: string,
    action: ProblemReviewAction,
    reason?: string,
    versionId?: string,
  ): Promise<void> => {
    setReviewing(true);
    try {
      const token = await getToken();
      const updated = await reviewCmsProblem(
        token,
        problemId,
        { action, reason, versionId },
        collegeTenantId,
      );
      setEditingDetail(updated);
      toast.success(
        action === ProblemReviewAction.APPROVE
          ? 'Problem approved & published'
          : 'Review decision recorded',
        `${updated.problem.title} updated.`,
      );
      await loadProblems();
    } catch (err: unknown) {
      toast.error(
        'Review action failed',
        err instanceof Error ? err.message : 'Unexpected error',
      );
    } finally {
      setReviewing(false);
    }
  };

  const handleToggleStatus = async (
    problem: PublicProblemSummary,
  ): Promise<void> => {
    if (
      problem.status !== ProblemStatus.PUBLISHED &&
      problem.status !== ProblemStatus.ARCHIVED
    ) {
      toast.warning(
        'Review required before publishing',
        'Open the editor Reviewer Approval tab to approve this problem first.',
      );
      return;
    }

    const nextStatus =
      problem.status === ProblemStatus.PUBLISHED
        ? ProblemStatus.ARCHIVED
        : ProblemStatus.PUBLISHED;

    setTogglingId(problem.id);
    try {
      const token = await getToken();
      await updateCmsProblem(
        token,
        problem.id,
        { status: nextStatus },
        collegeTenantId,
      );
      setProblems((prev) =>
        prev.map((item) =>
          item.id === problem.id ? { ...item, status: nextStatus } : item,
        ),
      );
      toast.success(
        nextStatus === ProblemStatus.PUBLISHED
          ? 'Problem published'
          : 'Problem disabled',
        `${problem.title} is now ${nextStatus === ProblemStatus.PUBLISHED ? 'Published' : 'Disabled'}.`,
      );
    } catch (err: unknown) {
      toast.error(
        'Status update failed',
        err instanceof Error ? err.message : 'Could not update problem status',
      );
    } finally {
      setTogglingId(null);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deletingProblem) return;
    try {
      const token = await getToken();
      await deleteCmsProblem(token, deletingProblem.id, collegeTenantId);
      setProblems((prev) => prev.filter((p) => p.id !== deletingProblem.id));
      toast.success('Problem removed', `${deletingProblem.title} was archived.`);
      setDeletingProblem(null);
    } catch (err: unknown) {
      toast.error(
        'Delete failed',
        err instanceof Error ? err.message : 'Could not delete problem',
      );
    }
  };

  const sortedProblems = useMemo(() => {
    return [...problems].sort((a, b) => {
      const an = a.problemNumber ?? Number.MAX_SAFE_INTEGER;
      const bn = b.problemNumber ?? Number.MAX_SAFE_INTEGER;
      if (an !== bn) return an - bn;
      return a.title.localeCompare(b.title);
    });
  }, [problems]);

  return (
    <div className="min-h-screen bg-fc-canvas px-6 py-8">
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Problems
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              Manage coding challenges, immutable versions, and the server-only hidden test vault.
            </p>
          </div>
          <Button variant="primary" size="md" onClick={openCreateModal}>
            <Plus className="h-4 w-4" />
            Add Problem
          </Button>
        </header>

        {/* Filter Bar + Table Card */}
        <Card className="p-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fc-border bg-white px-5 py-4">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter by difficulty"
                value={difficultyFilter}
                onChange={(e) => {
                  const match = new Map<string, DifficultyLevel>(
                    Object.values(DifficultyLevel).map((d) => [d, d]),
                  ).get(e.target.value);
                  setDifficultyFilter(match ?? '');
                }}
                className="rounded-xl border border-fc-border bg-fc-canvas px-3.5 py-2 text-sm font-medium text-slate-700 focus:border-fc-primary focus:outline-none"
              >
                <option value="">All Difficulty</option>
                <option value={DifficultyLevel.EASY}>Easy</option>
                <option value={DifficultyLevel.MEDIUM}>Medium</option>
                <option value={DifficultyLevel.HARD}>Hard</option>
              </select>

              <select
                aria-label="Filter by topic"
                value={topicFilter}
                onChange={(e) => { setTopicFilter(e.target.value); }}
                className="rounded-xl border border-fc-border bg-fc-canvas px-3.5 py-2 text-sm font-medium text-slate-700 focus:border-fc-primary focus:outline-none"
              >
                <option value="">All Topics</option>
                {topicOptions.map((topic) => (
                  <option key={topic} value={topic}>
                    {topic}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  const match = new Map<string, ProblemStatus>(
                    Object.values(ProblemStatus).map((s) => [s, s]),
                  ).get(e.target.value);
                  setStatusFilter(match ?? '');
                }}
                className="rounded-xl border border-fc-border bg-fc-canvas px-3.5 py-2 text-sm font-medium text-slate-700 focus:border-fc-primary focus:outline-none"
              >
                <option value="">All Status</option>
                <option value={ProblemStatus.PUBLISHED}>Published</option>
                <option value={ProblemStatus.ARCHIVED}>Disabled</option>
                <option value={ProblemStatus.IN_REVIEW}>In Review</option>
                <option value={ProblemStatus.DRAFT}>Draft</option>
              </select>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Search problems"
                value={searchQuery}
                onChange={(e) => { setSearchQuery(e.target.value); }}
                placeholder="Search problems..."
                className="w-full rounded-xl border border-fc-border bg-fc-canvas py-2 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-fc-primary focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {/* Data Table */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-fc-border bg-fc-canvas/60 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3.5 w-16">#</th>
                  <th className="px-5 py-3.5">Title</th>
                  <th className="px-5 py-3.5">Difficulty</th>
                  <th className="px-5 py-3.5">Topic</th>
                  <th className="px-5 py-3.5">Submissions</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-fc-border bg-white text-sm">
                {loading ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-5 py-12 text-center text-sm text-slate-500"
                    >
                      Loading problems...
                    </td>
                  </tr>
                ) : sortedProblems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-5 py-12 text-center text-sm text-slate-500"
                    >
                      No problems match your filters. Click{' '}
                      <button
                        type="button"
                        onClick={openCreateModal}
                        className="font-semibold text-fc-primary hover:underline"
                      >
                        + Add Problem
                      </button>{' '}
                      to create one.
                    </td>
                  </tr>
                ) : (
                  sortedProblems.map((problem, index) => {
                    const isPublished = problem.status === ProblemStatus.PUBLISHED;
                    const isDisabled = problem.status === ProblemStatus.ARCHIVED;
                    const canToggle = isPublished || isDisabled;
                    const primaryTopic = problem.tags[0] ?? 'General';
                    const extraTopics = Math.max(0, problem.tags.length - 1);

                    return (
                      <tr
                        key={problem.id}
                        className="transition-colors hover:bg-fc-canvas/50"
                      >
                        <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-500">
                          {problem.problemNumber ?? index + 1}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-slate-900">
                            {problem.title}
                          </div>
                          <div className="font-mono text-xs text-slate-400">
                            {problem.slug}
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${DIFFICULTY_PILL_CLASSES[problem.difficulty]}`}
                          >
                            {DIFFICULTY_LABEL[problem.difficulty]}
                          </span>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center rounded-lg bg-fc-primary-soft px-2.5 py-0.5 text-xs font-medium text-fc-primary">
                              {primaryTopic}
                            </span>
                            {extraTopics > 0 && (
                              <span className="text-xs text-slate-400">
                                +{extraTopics}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-medium text-slate-700">
                          {problem.submissionsCount.toLocaleString()}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isPublished}
                              aria-label={`Toggle status for ${problem.title}`}
                              disabled={togglingId === problem.id}
                              onClick={() => void handleToggleStatus(problem)}
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-fc-primary/30 disabled:opacity-50 ${
                                isPublished
                                  ? 'bg-emerald-500'
                                  : canToggle
                                    ? 'bg-slate-200'
                                    : 'bg-amber-200'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                                  isPublished ? 'translate-x-5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <span
                              className={`text-xs font-medium ${
                                isPublished
                                  ? 'text-emerald-700'
                                  : isDisabled
                                    ? 'text-slate-500'
                                    : 'text-amber-700'
                              }`}
                            >
                              {isPublished
                                ? 'Published'
                                : isDisabled
                                  ? 'Disabled'
                                  : problem.status === ProblemStatus.IN_REVIEW
                                    ? 'In Review'
                                    : 'Draft'}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Edit ${problem.title}`}
                              onClick={() => void openEditModal(problem)}
                              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-fc-primary-soft hover:text-fc-primary"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${problem.title}`}
                              onClick={() => { setDeletingProblem(problem); }}
                              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-red-50 hover:text-fc-danger"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {hasMore && nextCursor && (
            <div className="flex justify-center border-t border-fc-border bg-white py-3.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={loadingMore}
                onClick={() => void loadProblems(nextCursor)}
              >
                {loadingMore ? 'Loading more...' : 'Load More Problems'}
              </Button>
            </div>
          )}
        </Card>
      </div>

      {/* Add / Edit Problem Modal */}
      <ProblemEditorModal
        open={editorOpen}
        mode={editorMode}
        initialDetail={editingDetail}
        initialTestSuite={editingTestSuite}
        saving={saving}
        reviewing={reviewing}
        savingTestSuite={savingTestSuite}
        isCollegeAdmin={isCollegeAdmin}
        onClose={() => { setEditorOpen(false); }}
        onSaveProblem={handleSaveProblem}
        onSaveTestSuite={handleSaveTestSuite}
        onReviewAction={handleReviewAction}
        onSubmitForReview={handleSubmitForReview}
      />

      {/* Delete Confirmation Dialog */}
      {deletingProblem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete problem"
        >
          <Card className="w-full max-w-md space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-900">
              Delete “{deletingProblem.title}”?
            </h3>
            <p className="text-sm text-slate-600">
              This will archive and remove the problem from active CMS and student problem lists while preserving audit history.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setDeletingProblem(null); }}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => void confirmDelete()}
              >
                Delete Problem
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

export default ProblemsCmsPage;
