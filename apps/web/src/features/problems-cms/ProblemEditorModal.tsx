import {
  DifficultyLevel,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVisibility,
  type SampleTestCase,
  type TestCaseCategory,
  type TestCaseDefinition,
  type TestSuite,
} from '@fun-code/contracts';
import { Badge, Button } from '@fun-code/ui';
import {
  CheckCircle2,
  Code2,
  Eye,
  FileText,
  FlaskConical,
  Lock,
  Plus,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { type ReactElement, useEffect, useMemo, useState } from 'react';
import {
  type CheckerModeValue,
  checkerTypeToMode,
  CMS_LANGUAGE_OPTIONS,
  type CmsProblemDetailResponse,
  type ProblemEditorDraft,
} from './types';

export type EditorTabId =
  | 'statement'
  | 'starter'
  | 'tests'
  | 'checker'
  | 'review';

export interface ProblemEditorModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialDetail: CmsProblemDetailResponse | null;
  initialTestSuite: TestSuite | null;
  saving: boolean;
  reviewing: boolean;
  savingTestSuite: boolean;
  isCollegeAdmin: boolean;
  onClose: () => void;
  onSaveProblem: (draft: ProblemEditorDraft) => Promise<void>;
  onSaveTestSuite: (
    problemId: string,
    versionId: string | undefined,
    testCases: TestCaseDefinition[],
    privateEditorialMarkdown: string,
  ) => Promise<void>;
  onReviewAction: (
    problemId: string,
    action: ProblemReviewAction,
    reason?: string,
    versionId?: string,
  ) => Promise<void>;
  onSubmitForReview: (problemId: string, draft: ProblemEditorDraft) => Promise<void>;
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function buildEmptyDraft(isCollegeAdmin: boolean): ProblemEditorDraft {
  const defaultStarter: Record<string, string> = {};
  for (const lang of CMS_LANGUAGE_OPTIONS) {
    if (lang.id !== 'sqlite-3') {
      defaultStarter[lang.id] = lang.defaultStarter;
    }
  }

  return {
    problemNumber: '',
    title: '',
    slug: '',
    difficulty: DifficultyLevel.EASY,
    visibility: isCollegeAdmin
      ? ProblemVisibility.TENANT
      : ProblemVisibility.PUBLIC,
    status: ProblemStatus.DRAFT,
    tagsInput: 'Arrays, Hash Table',
    skillsInput: 'Problem Solving',
    statementMarkdown:
      'Describe the problem statement, edge cases, and expected behavior here.',
    inputFormat: 'Standard input format',
    outputFormat: 'Standard output format',
    constraintsMarkdown: '- `1 <= n <= 10^5`',
    sampleTestCases: [
      {
        input: '1 2',
        expectedOutput: '3',
        explanation: 'Example explanation',
      },
    ],
    supportedLanguages: ['python-3.12', 'cpp-17', 'java-21', 'node-22'],
    starterCodeByLanguage: defaultStarter,
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    checkerMode: 'whitespace',
    floatTolerance: 1e-6,
    sqlSchema: '',
    sqlSeed: '',
    testCases: [
      {
        id: 'tc-1',
        input: '1 2',
        expectedOutput: '3',
        isHidden: false,
        weight: 20,
        category: 'sample',
      },
      {
        id: 'tc-2',
        input: '10 20',
        expectedOutput: '30',
        isHidden: true,
        weight: 80,
        category: 'hidden',
      },
    ],
    privateEditorialMarkdown: '',
  };
}

function buildDraftFromDetail(
  detail: CmsProblemDetailResponse,
  suite: TestSuite | null,
): ProblemEditorDraft {
  const version = detail.draftVersion ?? detail.activeVersion;
  const starterCodeByLanguage: Record<string, string> = {
    ...(version?.starterCodeByLanguage ?? {}),
  };
  for (const lang of CMS_LANGUAGE_OPTIONS) {
    if (!starterCodeByLanguage[lang.id]) {
      starterCodeByLanguage[lang.id] = lang.defaultStarter;
    }
  }

  return {
    id: detail.problem.id,
    problemNumber:
      detail.problem.problemNumber !== undefined
        ? String(detail.problem.problemNumber)
        : '',
    title: detail.problem.title,
    slug: detail.problem.slug,
    difficulty: detail.problem.difficulty,
    visibility: detail.problem.visibility,
    status: detail.problem.status,
    tagsInput: detail.problem.tags.join(', '),
    skillsInput: (detail.problem.skills ?? []).join(', '),
    statementMarkdown:
      version?.statementMarkdown ??
      'Describe the problem statement and constraints.',
    inputFormat: version?.inputFormat ?? 'Standard input',
    outputFormat: version?.outputFormat ?? 'Standard output',
    constraintsMarkdown: version?.constraintsMarkdown ?? '- `1 <= n <= 10^5`',
    sampleTestCases:
      version?.sampleTestCases && version.sampleTestCases.length > 0
        ? version.sampleTestCases.map((s) => ({ ...s }))
        : [{ input: '', expectedOutput: '' }],
    supportedLanguages:
      version?.supportedLanguages && version.supportedLanguages.length > 0
        ? [...version.supportedLanguages]
        : ['python-3.12'],
    starterCodeByLanguage,
    timeLimitMs: version?.timeLimitMs ?? 2000,
    memoryLimitMb: version?.memoryLimitMb ?? 256,
    checkerMode: checkerTypeToMode(version?.checkerConfig?.type),
    floatTolerance: version?.checkerConfig?.floatTolerance ?? 1e-6,
    sqlSchema: version?.checkerConfig?.sqlSchema ?? '',
    sqlSeed: version?.checkerConfig?.sqlSeed ?? '',
    testCases:
      suite?.testCases && suite.testCases.length > 0
        ? suite.testCases.map((tc) => ({ ...tc }))
        : [
            {
              id: 'tc-1',
              input: version?.sampleTestCases[0]?.input ?? '',
              expectedOutput: version?.sampleTestCases[0]?.expectedOutput ?? '',
              isHidden: false,
              weight: 20,
              category: 'sample',
            },
          ],
    privateEditorialMarkdown: suite?.privateEditorialMarkdown ?? '',
  };
}

const CHECKER_CARDS: Array<{
  mode: CheckerModeValue;
  title: string;
  description: string;
}> = [
  {
    mode: 'exact',
    title: 'Exact Match',
    description: 'Byte-for-byte comparison (CRLF normalized to LF).',
  },
  {
    mode: 'whitespace',
    title: 'Whitespace Normalized',
    description: 'Trims trailing spaces and normalizes consecutive whitespace.',
  },
  {
    mode: 'float',
    title: 'Floating Point',
    description: 'Token-by-token numeric comparison within epsilon tolerance.',
  },
  {
    mode: 'sql',
    title: 'SQL Read-Only',
    description: 'Executes read-only SELECT/WITH against isolated SQLite seed.',
  },
];

const STATUS_BADGE_MAP: Record<
  ProblemStatus,
  { label: string; variant: 'indigo' | 'success' | 'warning' | 'danger' }
> = {
  [ProblemStatus.DRAFT]: { label: 'Draft', variant: 'indigo' },
  [ProblemStatus.IN_REVIEW]: { label: 'In Review', variant: 'warning' },
  [ProblemStatus.PUBLISHED]: { label: 'Published', variant: 'success' },
  [ProblemStatus.ARCHIVED]: { label: 'Disabled / Archived', variant: 'danger' },
};

export function ProblemEditorModal({
  open,
  mode,
  initialDetail,
  initialTestSuite,
  saving,
  reviewing,
  savingTestSuite,
  isCollegeAdmin,
  onClose,
  onSaveProblem,
  onSaveTestSuite,
  onReviewAction,
  onSubmitForReview,
}: ProblemEditorModalProps): ReactElement | null {
  const [activeTab, setActiveTab] = useState<EditorTabId>('statement');
  const [draft, setDraft] = useState<ProblemEditorDraft>(() =>
    buildEmptyDraft(isCollegeAdmin),
  );
  const [slugTouched, setSlugTouched] = useState(false);
  const [previewMarkdown, setPreviewMarkdown] = useState(false);
  const [activeLangId, setActiveLangId] = useState<string>('python-3.12');
  const [testFilter, setTestFilter] = useState<'all' | 'public' | 'hidden'>('all');
  const [reviewReason, setReviewReason] = useState('');

  useEffect(() => {
    if (!open) return;
    setActiveTab('statement');
    setPreviewMarkdown(false);
    setReviewReason('');
    if (mode === 'edit' && initialDetail) {
      const next = buildDraftFromDetail(initialDetail, initialTestSuite);
      setDraft(next);
      setSlugTouched(true);
      setActiveLangId(next.supportedLanguages[0] ?? 'python-3.12');
    } else {
      setDraft(buildEmptyDraft(isCollegeAdmin));
      setSlugTouched(false);
      setActiveLangId('python-3.12');
    }
  }, [open, mode, initialDetail, initialTestSuite, isCollegeAdmin]);

  const filteredTestCases = useMemo(() => {
    if (testFilter === 'public') {
      return draft.testCases.filter((tc) => !tc.isHidden);
    }
    if (testFilter === 'hidden') {
      return draft.testCases.filter((tc) => tc.isHidden);
    }
    return draft.testCases;
  }, [draft.testCases, testFilter]);

  if (!open) {
    return null;
  }

  const problemId = initialDetail?.problem.id;
  const activeVersion = initialDetail?.activeVersion ?? null;
  const draftVersion = initialDetail?.draftVersion ?? null;
  const currentEditingVersionId = draftVersion?.id ?? activeVersion?.id;
  const isPublishedImmutable =
    mode === 'edit' &&
    Boolean(activeVersion) &&
    !draftVersion &&
    initialDetail?.problem.status === ProblemStatus.PUBLISHED;

  const updateField = <K extends keyof ProblemEditorDraft>(
    key: K,
    value: ProblemEditorDraft[K],
  ): void => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleTitleChange = (nextTitle: string): void => {
    setDraft((prev) => ({
      ...prev,
      title: nextTitle,
      slug: !slugTouched && mode === 'create' ? slugify(nextTitle) : prev.slug,
    }));
  };

  const toggleLanguage = (langId: string): void => {
    setDraft((prev) => {
      const exists = prev.supportedLanguages.includes(langId);
      if (exists && prev.supportedLanguages.length === 1) {
        return prev;
      }
      const nextLangs = exists
        ? prev.supportedLanguages.filter((l) => l !== langId)
        : [...prev.supportedLanguages, langId];
      return { ...prev, supportedLanguages: nextLangs };
    });
  };

  const addSampleCase = (): void => {
    updateField('sampleTestCases', [
      ...draft.sampleTestCases,
      { input: '', expectedOutput: '', explanation: '' },
    ]);
  };

  const updateSampleCase = (
    idx: number,
    patch: Partial<SampleTestCase>,
  ): void => {
    const next = draft.sampleTestCases.map((item, i) =>
      i === idx ? { ...item, ...patch } : item,
    );
    updateField('sampleTestCases', next);
  };

  const removeSampleCase = (idx: number): void => {
    if (draft.sampleTestCases.length <= 1) return;
    updateField(
      'sampleTestCases',
      draft.sampleTestCases.filter((_, i) => i !== idx),
    );
  };

  const addVaultTestCase = (isHidden: boolean): void => {
    const nextIndex = draft.testCases.length + 1;
    const category: TestCaseCategory = isHidden ? 'hidden' : 'sample';
    updateField('testCases', [
      ...draft.testCases,
      {
        id: `tc-${nextIndex}`,
        input: '',
        expectedOutput: '',
        isHidden,
        weight: isHidden ? 25 : 10,
        category,
      },
    ]);
  };

  const updateVaultTestCase = (
    id: string,
    patch: Partial<TestCaseDefinition>,
  ): void => {
    updateField(
      'testCases',
      draft.testCases.map((tc) => (tc.id === id ? { ...tc, ...patch } : tc)),
    );
  };

  const removeVaultTestCase = (id: string): void => {
    if (draft.testCases.length <= 1) return;
    updateField(
      'testCases',
      draft.testCases.filter((tc) => tc.id !== id),
    );
  };

  const tabs: Array<{
    id: EditorTabId;
    label: string;
    icon: typeof FileText;
  }> = [
    { id: 'statement', label: 'Statement & Examples', icon: FileText },
    { id: 'starter', label: 'Starter Code', icon: Code2 },
    { id: 'tests', label: 'Public vs Hidden Tests', icon: FlaskConical },
    { id: 'checker', label: 'Checker Mode', icon: SlidersHorizontal },
    { id: 'review', label: 'Reviewer Approval', icon: ShieldCheck },
  ];

  const statusMeta = STATUS_BADGE_MAP[draft.status];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="problem-editor-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-fc-border bg-fc-card shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex items-center justify-between border-b border-fc-border px-6 py-4">
          <div className="flex items-center gap-3">
            <h2
              id="problem-editor-title"
              className="font-display text-lg font-bold text-slate-900"
            >
              {mode === 'create'
                ? 'Add Problem'
                : `Edit Problem: ${draft.title || 'Untitled'}`}
            </h2>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            {isPublishedImmutable && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-fc-primary">
                <Lock className="h-3 w-3" />
                Live v{activeVersion?.versionNumber} immutable — saving creates draft
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Metadata Bar */}
        <div className="grid grid-cols-1 gap-3 border-b border-fc-border bg-fc-canvas/60 px-6 py-3 sm:grid-cols-6">
          <div className="sm:col-span-1">
            <label className="block text-xs font-medium text-slate-600">
              #
            </label>
            <input
              type="number"
              min={1}
              value={draft.problemNumber}
              onChange={(e) => { updateField('problemNumber', e.target.value); }}
              placeholder="Auto"
              className="mt-1 w-full rounded-lg border border-fc-border bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600">
              Title
            </label>
            <input
              type="text"
              value={draft.title}
              onChange={(e) => { handleTitleChange(e.target.value); }}
              placeholder="e.g. Two Sum"
              className="mt-1 w-full rounded-lg border border-fc-border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-xs font-medium text-slate-600">
              Slug
            </label>
            <input
              type="text"
              value={draft.slug}
              onChange={(e) => {
                setSlugTouched(true);
                updateField('slug', e.target.value);
              }}
              placeholder="two-sum"
              className="mt-1 w-full rounded-lg border border-fc-border bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="block text-xs font-medium text-slate-600">
              Difficulty
            </label>
            <select
              value={draft.difficulty}
              onChange={(e) => {
                const match = new Map<string, DifficultyLevel>(
                  Object.values(DifficultyLevel).map((d) => [d, d]),
                ).get(e.target.value);
                if (match) {
                  updateField('difficulty', match);
                }
              }}
              className="mt-1 w-full rounded-lg border border-fc-border bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-fc-primary focus:outline-none"
            >
              <option value={DifficultyLevel.EASY}>Easy</option>
              <option value={DifficultyLevel.MEDIUM}>Medium</option>
              <option value={DifficultyLevel.HARD}>Hard</option>
            </select>
          </div>
          <div className="sm:col-span-1">
            <label className="block text-xs font-medium text-slate-600">
              Visibility
            </label>
            <select
              value={draft.visibility}
              disabled={isCollegeAdmin}
              onChange={(e) => {
                const match = new Map<string, ProblemVisibility>(
                  Object.values(ProblemVisibility).map((v) => [v, v]),
                ).get(e.target.value);
                if (match) {
                  updateField('visibility', match);
                }
              }}
              className="mt-1 w-full rounded-lg border border-fc-border bg-white px-2.5 py-1.5 text-sm text-slate-900 disabled:bg-slate-100 focus:border-fc-primary focus:outline-none"
            >
              <option value={ProblemVisibility.PUBLIC}>Public</option>
              <option value={ProblemVisibility.TENANT}>Tenant Only</option>
              <option value={ProblemVisibility.PRIVATE}>Private</option>
            </select>
          </div>

          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-600">
              Topics / Tags (comma-separated)
            </label>
            <input
              type="text"
              value={draft.tagsInput}
              onChange={(e) => { updateField('tagsInput', e.target.value); }}
              placeholder="Arrays, Hash Table"
              className="mt-1 w-full rounded-lg border border-fc-border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600">
              Skills (comma-separated)
            </label>
            <input
              type="text"
              value={draft.skillsInput}
              onChange={(e) => { updateField('skillsInput', e.target.value); }}
              placeholder="Hashing, Two Pointers"
              className="mt-1 w-full rounded-lg border border-fc-border bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-fc-primary focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:col-span-1">
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Time (ms)
              </label>
              <input
                type="number"
                min={100}
                max={30000}
                value={draft.timeLimitMs}
                onChange={(e) => { updateField('timeLimitMs', Number(e.target.value) || 2000); }
                }
                className="mt-1 w-full rounded-lg border border-fc-border bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Mem (MB)
              </label>
              <input
                type="number"
                min={16}
                max={2048}
                value={draft.memoryLimitMb}
                onChange={(e) => { updateField('memoryLimitMb', Number(e.target.value) || 256); }
                }
                className="mt-1 w-full rounded-lg border border-fc-border bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-fc-primary focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Tab Bar */}
        <div
          role="tablist"
          aria-label="Problem editor tabs"
          className="flex flex-wrap gap-1 border-b border-fc-border bg-white px-6 pt-2"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => { setActiveTab(tab.id); }}
                className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  selected
                    ? 'border-fc-primary text-fc-primary'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {activeTab === 'statement' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-slate-800">
                  Problem Statement (Markdown)
                </label>
                <button
                  type="button"
                  onClick={() => { setPreviewMarkdown((p) => !p); }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-fc-border px-3 py-1 text-xs font-medium text-slate-700 hover:bg-fc-primary-soft hover:text-fc-primary"
                >
                  <Eye className="h-3.5 w-3.5" />
                  {previewMarkdown ? 'Edit Markdown' : 'Preview'}
                </button>
              </div>

              {previewMarkdown ? (
                <div className="min-h-[160px] whitespace-pre-wrap rounded-xl border border-fc-border bg-fc-canvas p-4 text-sm text-slate-800">
                  {draft.statementMarkdown}
                </div>
              ) : (
                <textarea
                  rows={6}
                  value={draft.statementMarkdown}
                  onChange={(e) => { updateField('statementMarkdown', e.target.value); }
                  }
                  className="w-full rounded-xl border border-fc-border bg-white p-3 font-mono text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                />
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Input Format
                  </label>
                  <textarea
                    rows={3}
                    value={draft.inputFormat}
                    onChange={(e) => { updateField('inputFormat', e.target.value); }}
                    className="mt-1 w-full rounded-xl border border-fc-border p-2.5 text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Output Format
                  </label>
                  <textarea
                    rows={3}
                    value={draft.outputFormat}
                    onChange={(e) => { updateField('outputFormat', e.target.value); }
                    }
                    className="mt-1 w-full rounded-xl border border-fc-border p-2.5 text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Constraints
                  </label>
                  <textarea
                    rows={3}
                    value={draft.constraintsMarkdown}
                    onChange={(e) => { updateField('constraintsMarkdown', e.target.value); }
                    }
                    className="mt-1 w-full rounded-xl border border-fc-border p-2.5 font-mono text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-800">
                    Public Examples (Visible to Students)
                  </h3>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={addSampleCase}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Example
                  </Button>
                </div>

                {draft.sampleTestCases.map((sample, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-fc-border bg-fc-canvas/50 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-600">
                        Example #{idx + 1}
                      </span>
                      {draft.sampleTestCases.length > 1 && (
                        <button
                          type="button"
                          onClick={() => { removeSampleCase(idx); }}
                          className="text-xs text-fc-danger hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500">
                          Input
                        </label>
                        <textarea
                          rows={2}
                          value={sample.input}
                          onChange={(e) => { updateSampleCase(idx, { input: e.target.value }); }
                          }
                          className="mt-1 w-full rounded-lg border border-fc-border bg-white p-2 font-mono text-xs text-slate-800"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500">
                          Expected Output
                        </label>
                        <textarea
                          rows={2}
                          value={sample.expectedOutput}
                          onChange={(e) => { updateSampleCase(idx, {
                              expectedOutput: e.target.value,
                            }); }
                          }
                          className="mt-1 w-full rounded-lg border border-fc-border bg-white p-2 font-mono text-xs text-slate-800"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={sample.explanation ?? ''}
                      onChange={(e) => { updateSampleCase(idx, { explanation: e.target.value }); }
                      }
                      placeholder="Optional explanation..."
                      className="w-full rounded-lg border border-fc-border bg-white px-2.5 py-1.5 text-xs text-slate-700"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'starter' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-slate-600">
                  Enable supported languages and edit starter templates per language.
                </p>
                <div className="flex flex-wrap gap-2">
                  {CMS_LANGUAGE_OPTIONS.map((lang) => {
                    const enabled = draft.supportedLanguages.includes(lang.id);
                    const selected = activeLangId === lang.id;
                    return (
                      <div
                        key={lang.id}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium ${
                          selected
                            ? 'border-fc-primary bg-fc-primary-soft text-fc-primary'
                            : 'border-fc-border bg-white text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={() => { toggleLanguage(lang.id); }}
                          aria-label={`Enable ${lang.label}`}
                          className="accent-fc-primary"
                        />
                        <button
                          type="button"
                          onClick={() => { setActiveLangId(lang.id); }}
                          className="font-medium"
                        >
                          {lang.shortLabel}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Starter Code (
                    {CMS_LANGUAGE_OPTIONS.find((l) => l.id === activeLangId)
                      ?.label ?? activeLangId}
                    )
                  </span>
                  {!draft.supportedLanguages.includes(activeLangId) && (
                    <span className="text-xs text-amber-600">
                      Language currently disabled for this problem
                    </span>
                  )}
                </div>
                <textarea
                  rows={14}
                  value={draft.starterCodeByLanguage[activeLangId] ?? ''}
                  onChange={(e) => { updateField('starterCodeByLanguage', {
                      ...draft.starterCodeByLanguage,
                      [activeLangId]: e.target.value,
                    }); }
                  }
                  className="w-full rounded-xl border border-fc-border bg-slate-950 p-4 font-mono text-xs text-slate-100 focus:border-fc-primary focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab === 'tests' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-100 bg-fc-primary-soft/60 px-4 py-3">
                <div className="flex items-center gap-2.5 text-xs text-slate-700">
                  <Lock className="h-4 w-4 text-fc-primary shrink-0" />
                  <span>
                    Hidden test cases & private editorial live in the{' '}
                    <strong>strictly server-only</strong>{' '}
                    <code className="font-mono">
                      problems/{'{id}'}/testSuites
                    </code>{' '}
                    vault and are never exposed on public problem endpoints.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => { addVaultTestCase(false); }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Public Case
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => { addVaultTestCase(true); }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Hidden Case
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="inline-flex rounded-xl border border-fc-border bg-fc-canvas p-1 text-xs font-medium">
                  {(['all', 'public', 'hidden'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => { setTestFilter(f); }}
                      className={`rounded-lg px-3 py-1 capitalize transition-colors ${
                        testFilter === f
                          ? 'bg-white text-fc-primary shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f} (
                      {f === 'all'
                        ? draft.testCases.length
                        : f === 'public'
                          ? draft.testCases.filter((t) => !t.isHidden).length
                          : draft.testCases.filter((t) => t.isHidden).length}
                      )
                    </button>
                  ))}
                </div>

                {mode === 'edit' && problemId && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={savingTestSuite}
                    onClick={() =>
                      void onSaveTestSuite(
                        problemId,
                        currentEditingVersionId,
                        draft.testCases,
                        draft.privateEditorialMarkdown,
                      )
                    }
                  >
                    {savingTestSuite ? 'Saving Vault...' : 'Save Hidden Test Vault'}
                  </Button>
                )}
              </div>

              <div className="space-y-3">
                {filteredTestCases.map((tc) => (
                  <div
                    key={tc.id}
                    className={`rounded-xl border p-3 space-y-2 ${
                      tc.isHidden
                        ? 'border-indigo-200 bg-indigo-50/30'
                        : 'border-fc-border bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-700">
                          {tc.id}
                        </span>
                        <Badge variant={tc.isHidden ? 'indigo' : 'success'}>
                          {tc.isHidden ? 'Hidden Vault' : 'Public'}
                        </Badge>
                        <select
                          value={tc.category ?? (tc.isHidden ? 'hidden' : 'sample')}
                          onChange={(e) => { updateVaultTestCase(tc.id, {
                              category: e.target.value as TestCaseCategory,
                            }); }
                          }
                          className="rounded-lg border border-fc-border bg-white px-2 py-0.5 text-xs text-slate-700"
                        >
                          <option value="sample">sample</option>
                          <option value="hidden">hidden</option>
                          <option value="boundary">boundary</option>
                          <option value="stress">stress</option>
                        </select>
                      </div>

                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                          <input
                            type="checkbox"
                            checked={tc.isHidden}
                            onChange={(e) => { updateVaultTestCase(tc.id, {
                                isHidden: e.target.checked,
                              }); }
                            }
                            className="accent-fc-primary"
                          />
                          Hidden
                        </label>
                        <label className="inline-flex items-center gap-1 text-xs text-slate-600">
                          Weight
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            value={tc.weight}
                            onChange={(e) => { updateVaultTestCase(tc.id, {
                                weight: Math.max(1, Number(e.target.value) || 1),
                              }); }
                            }
                            className="w-16 rounded-lg border border-fc-border bg-white px-2 py-0.5 text-xs"
                          />
                        </label>
                        {draft.testCases.length > 1 && (
                          <button
                            type="button"
                            onClick={() => { removeVaultTestCase(tc.id); }}
                            aria-label={`Delete test case ${tc.id}`}
                            className="text-slate-400 hover:text-fc-danger"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500">
                          Input
                        </label>
                        <textarea
                          rows={2}
                          value={tc.input}
                          onChange={(e) => { updateVaultTestCase(tc.id, { input: e.target.value }); }
                          }
                          className="mt-1 w-full rounded-lg border border-fc-border bg-white p-2 font-mono text-xs text-slate-800"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500">
                          Expected Output
                        </label>
                        <textarea
                          rows={2}
                          value={tc.expectedOutput}
                          onChange={(e) => { updateVaultTestCase(tc.id, {
                              expectedOutput: e.target.value,
                            }); }
                          }
                          className="mt-1 w-full rounded-lg border border-fc-border bg-white p-2 font-mono text-xs text-slate-800"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Private Editorial (Server-Only — Never Exposed to Students)
                </label>
                <textarea
                  rows={4}
                  value={draft.privateEditorialMarkdown}
                  onChange={(e) => { updateField('privateEditorialMarkdown', e.target.value); }
                  }
                  placeholder="Internal reference solution notes, complexity proof, and edge-case checklist..."
                  className="mt-1 w-full rounded-xl border border-fc-border bg-white p-3 font-mono text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab === 'checker' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Select how the isolated Judge Worker compares student stdout or SQL query results against expected output.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {CHECKER_CARDS.map((card) => {
                  const selected = draft.checkerMode === card.mode;
                  return (
                    <button
                      key={card.mode}
                      type="button"
                      onClick={() => { updateField('checkerMode', card.mode); }}
                      className={`rounded-xl border p-4 text-left transition-all ${
                        selected
                          ? 'border-fc-primary bg-fc-primary-soft/60 ring-2 ring-fc-primary/20'
                          : 'border-fc-border bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-display text-sm font-semibold text-slate-900">
                          {card.title}
                        </span>
                        <code className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-fc-primary border border-fc-border">
                          {card.mode}
                        </code>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-600">
                        {card.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {draft.checkerMode === 'float' && (
                <div className="rounded-xl border border-fc-border bg-fc-canvas/60 p-4">
                  <label className="block text-xs font-semibold text-slate-700">
                    Floating-Point Tolerance (Epsilon)
                  </label>
                  <input
                    type="number"
                    step="0.000001"
                    min="0.000000001"
                    max="1"
                    value={draft.floatTolerance}
                    onChange={(e) => { updateField(
                        'floatTolerance',
                        Number(e.target.value) || 1e-6,
                      ); }
                    }
                    className="mt-1.5 w-48 rounded-lg border border-fc-border bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
              )}

              {draft.checkerMode === 'sql' && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-fc-border bg-fc-canvas/60 p-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      SQL Schema (DDL)
                    </label>
                    <textarea
                      rows={5}
                      value={draft.sqlSchema}
                      onChange={(e) => { updateField('sqlSchema', e.target.value); }}
                      placeholder="CREATE TABLE Employee (...);"
                      className="mt-1 w-full rounded-lg border border-fc-border bg-white p-2.5 font-mono text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Default SQL Seed Data (Server-Only)
                    </label>
                    <textarea
                      rows={5}
                      value={draft.sqlSeed}
                      onChange={(e) => { updateField('sqlSeed', e.target.value); }}
                      placeholder="INSERT INTO Employee VALUES ...;"
                      className="mt-1 w-full rounded-lg border border-fc-border bg-white p-2.5 font-mono text-xs text-slate-800"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'review' && (
            <div className="space-y-5">
              {/* Workflow State Stepper */}
              <div className="rounded-xl border border-fc-border bg-fc-canvas/60 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Workflow State Machine
                </h3>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold">
                  {[
                    ProblemStatus.DRAFT,
                    ProblemStatus.IN_REVIEW,
                    ProblemStatus.PUBLISHED,
                    ProblemStatus.ARCHIVED,
                  ].map((step, i) => {
                    const active = draft.status === step;
                    return (
                      <div key={step} className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-3 py-1 ${
                            active
                              ? 'bg-fc-primary text-white'
                              : 'bg-white text-slate-500 border border-fc-border'
                          }`}
                        >
                          {step === ProblemStatus.IN_REVIEW ? 'REVIEW' : step}
                        </span>
                        {i < 3 && <span className="text-slate-300">→</span>}
                      </div>
                    );
                  })}
                </div>
              </div>

              {mode === 'create' ? (
                <div className="rounded-xl border border-fc-border bg-white p-4 text-sm text-slate-600">
                  Save the problem first as a <strong>DRAFT</strong>, then submit it for reviewer approval.
                </div>
              ) : (
                <>
                  {/* Version History & Immutability */}
                  <div className="rounded-xl border border-fc-border bg-white p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-slate-800">
                        Version History (Published Versions are Immutable)
                      </h3>
                      <span className="text-xs text-slate-500">
                        {initialDetail?.versions.length ?? 0} version(s)
                      </span>
                    </div>
                    <div className="divide-y divide-fc-border">
                      {(initialDetail?.versions ?? []).map((v) => (
                        <div
                          key={v.id}
                          className="flex flex-wrap items-center justify-between py-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-slate-800">
                              v{v.versionNumber}
                            </span>
                            <span className="font-mono text-slate-400">
                              ({v.id})
                            </span>
                            {initialDetail?.problem.currentVersionId === v.id && (
                              <Badge variant="success">Live Published</Badge>
                            )}
                            {initialDetail?.problem.draftVersionId === v.id && (
                              <Badge variant="warning">Pending Draft</Badge>
                            )}
                          </div>
                          <span className="text-slate-500">
                            {v.status ?? ProblemStatus.DRAFT} · {v.createdAt.slice(0, 10)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Review Controls */}
                  <div className="rounded-xl border border-fc-border bg-white p-4 space-y-3">
                    <label className="block text-xs font-semibold text-slate-700">
                      Reviewer Notes / Feedback Reason (required for Reject or Request Changes)
                    </label>
                    <textarea
                      rows={3}
                      value={reviewReason}
                      onChange={(e) => { setReviewReason(e.target.value); }}
                      placeholder="Enter review notes or change requests..."
                      className="w-full rounded-xl border border-fc-border p-3 text-xs text-slate-800 focus:border-fc-primary focus:outline-none"
                    />

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      {problemId &&
                        (draft.status === ProblemStatus.DRAFT ||
                          Boolean(draftVersion)) && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={reviewing || saving}
                            onClick={() =>
                              void onSubmitForReview(problemId, draft)
                            }
                          >
                            <Send className="h-3.5 w-3.5" />
                            Submit for Review
                          </Button>
                        )}

                      {problemId &&
                        (draft.status === ProblemStatus.IN_REVIEW ||
                          draftVersion?.status === ProblemStatus.IN_REVIEW) && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={reviewing}
                              onClick={() =>
                                void onReviewAction(
                                  problemId,
                                  ProblemReviewAction.APPROVE,
                                  reviewReason.trim() || 'Approved for publication',
                                  currentEditingVersionId,
                                )
                              }
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve & Publish
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={reviewing || reviewReason.trim().length < 3}
                              onClick={() =>
                                void onReviewAction(
                                  problemId,
                                  ProblemReviewAction.REQUEST_CHANGES,
                                  reviewReason.trim(),
                                  currentEditingVersionId,
                                )
                              }
                            >
                              Request Changes
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              disabled={reviewing || reviewReason.trim().length < 3}
                              onClick={() =>
                                void onReviewAction(
                                  problemId,
                                  ProblemReviewAction.REJECT,
                                  reviewReason.trim(),
                                  currentEditingVersionId,
                                )
                              }
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Reject
                            </Button>
                          </>
                        )}
                    </div>

                    {initialDetail?.problem.reviewComment && (
                      <p className="text-xs text-slate-500 pt-1">
                        Last review note: “{initialDetail.problem.reviewComment}”
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-fc-border bg-white px-6 py-3.5">
          <span className="text-xs text-slate-500">
            {mode === 'create'
              ? 'Creates draft problem + initial version + hidden test suite.'
              : 'Saving updates metadata/version without mutating published snapshots.'}
          </span>
          <div className="flex items-center gap-2.5">
            <Button variant="ghost" size="md" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={saving || !draft.title.trim() || !draft.slug.trim()}
              onClick={() => void onSaveProblem(draft)}
            >
              {saving
                ? 'Saving...'
                : mode === 'create'
                  ? 'Create Problem'
                  : isPublishedImmutable
                    ? 'Save New Draft Version'
                    : 'Save Changes'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
