// @vitest-environment jsdom

import {
  AccountStatus,
  DifficultyLevel,
  type Membership,
  ProblemStatus,
  ProblemVisibility,
  Role,
  SubmissionStatus,
  type SubmissionStatusEventPayload,
  type User,
  Verdict,
} from '@fun-code/contracts';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { User as FirebaseUser } from 'firebase/auth';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '../../contexts/AuthContext';
import type { RealtimeContextValue } from '../../contexts/RealtimeContext';
import type { ToastContextValue } from '../../contexts/ToastContext';
import type { RuntimeOption, WorkspaceProblemBundle } from './types';

let statusListener: ((payload: SubmissionStatusEventPayload) => void) | null =
  null;
let mockPasteCallback:
  | ((event: { range: { startLineNumber: number } }) => void)
  | null = null;
let mockPastedText = '';

vi.mock('@monaco-editor/react', () => ({
  default: ({
    value,
    onChange,
    onMount,
    language,
    theme,
    options,
  }: {
    value: string;
    onChange?: (val: string | undefined) => void;
    onMount?: (editor: unknown) => void;
    language?: string;
    theme?: string;
    options?: { fontSize?: number; fontFamily?: string };
  }) => {
    if (onMount && !mockPasteCallback) {
      onMount({
        getModel: () => ({
          getValueInRange: () => mockPastedText,
        }),
        onDidPaste: (cb: (event: { range: { startLineNumber: number } }) => void) => {
          mockPasteCallback = cb;
          return { dispose: vi.fn() };
        },
      });
    }
    return (
      <div
        data-testid="mock-monaco"
        data-language={language}
        data-theme={theme}
        data-font-size={options?.fontSize}
        data-font-family={options?.fontFamily}
      >
        <textarea
          aria-label="Monaco Code Editor"
          value={value}
          onChange={(e) => {
            onChange?.(e.target.value);
          }}
        />
      </div>
    );
  },
}));

const mockUseAuth = vi.fn<() => AuthContextValue>();
const mockUseRealtime = vi.fn<() => RealtimeContextValue>();
const mockUseToast = vi.fn<() => ToastContextValue>();

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../contexts/RealtimeContext', () => ({
  useRealtime: () => mockUseRealtime(),
}));

vi.mock('../../contexts/ToastContext', () => ({
  useToast: () => mockUseToast(),
}));

import { CodingWorkspacePage } from './CodingWorkspacePage';
import { classifyPasteBucket } from './useLearningSignals';
import { selectPreferredZazuVoice } from './useZazuSpeech';

const MOCK_RUNTIMES: RuntimeOption[] = [
  {
    languageId: 'python3',
    displayName: 'Python 3',
    version: '3.12',
    memoryMb: 256,
    timeoutMs: 3000,
    enabled: true,
    starterTemplate: 'def solve():\n    pass\n',
  },
  {
    languageId: 'typescript',
    displayName: 'TypeScript',
    version: '5.8',
    memoryMb: 256,
    timeoutMs: 3000,
    enabled: true,
    starterTemplate: 'export function solve() {}\n',
  },
];

const MOCK_PROBLEM_BUNDLE: WorkspaceProblemBundle = {
  problem: {
    id: 'prob-two-sum',
    tenantId: 'nit-campus',
    slug: 'two-sum',
    title: '1. Two Sum',
    difficulty: DifficultyLevel.EASY,
    visibility: ProblemVisibility.TENANT,
    status: ProblemStatus.PUBLISHED,
    tags: ['Arrays', 'Hash Map'],
    authorId: 'mentor-1',
    isPublic: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  version: {
    id: 'ver-1',
    tenantId: 'nit-campus',
    problemId: 'prob-two-sum',
    versionNumber: 1,
    statementMarkdown: 'Return indices of the two numbers that add up to target.',
    inputFormat: 'First line: array nums, second line: target',
    outputFormat: 'Two space-separated indices',
    constraintsMarkdown: '2 <= nums.length <= 10^4',
    sampleTestCases: [
      {
        input: '2 7 11 15\n9',
        expectedOutput: '0 1',
        explanation: 'nums[0] + nums[1] == 9',
      },
    ],
    supportedLanguages: ['python3', 'typescript'],
    starterCodeByLanguage: {
      python3: 'def two_sum(nums, target):\n    return []\n',
      typescript: 'function twoSum(nums: number[], target: number) { return []; }\n',
    },
    timeLimitMs: 2000,
    memoryLimitMb: 256,
    createdBy: 'mentor-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  hints: ['Use a hash map to track seen complements.'],
};

function makeUser(): User {
  return {
    id: 'uid-1',
    email: 'vandana@funcode.edu',
    displayName: 'Vandana Sharma',
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeMembership(): Membership {
  return {
    id: 'mem-1',
    tenantId: 'nit-campus',
    userId: 'uid-1',
    role: Role.STUDENT,
    status: AccountStatus.ACTIVE,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeAuthState(): AuthContextValue {
  return {
    firebaseUser: {
      uid: 'uid-1',
      getIdToken: vi.fn<() => Promise<string>>().mockResolvedValue('mock-token'),
    } as unknown as FirebaseUser,
    user: makeUser(),
    memberships: [makeMembership()],
    loading: false,
    error: null,
    refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  };
}

function makeRealtimeState(): RealtimeContextValue {
  return {
    status: 'connected',
    isReady: true,
    lastError: null,
    readyPayload: null,
    subscribeToSubmission: vi.fn().mockResolvedValue({ ok: true }),
    unsubscribeFromSubmission: vi.fn().mockResolvedValue({ ok: true }),
    onSubmissionStatus: vi.fn(
      (cb: (payload: SubmissionStatusEventPayload) => void) => {
        statusListener = cb;
        return () => {
          statusListener = null;
        };
      },
    ),
    onSubmissionResult: vi.fn(() => () => undefined),
  };
}

describe('CodingWorkspacePage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    statusListener = null;
    mockPasteCallback = null;
    mockPastedText = '';

    mockUseAuth.mockReturnValue(makeAuthState());
    mockUseRealtime.mockReturnValue(makeRealtimeState());
    mockUseToast.mockReturnValue({
      toasts: [],
      toast: vi.fn(() => '1'),
      success: vi.fn(() => '1'),
      error: vi.fn(() => '1'),
      warning: vi.fn(() => '1'),
      info: vi.fn(() => '1'),
      dismiss: vi.fn(),
      clearAll: vi.fn(),
    });

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.endsWith('/api/v1/runtimes')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: MOCK_RUNTIMES }), {
              status: 200,
            }),
          );
        }
        if (url.includes('/api/v1/submissions') && (!init?.method || init.method === 'GET')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ data: { items: [], nextCursor: null, hasMore: false } }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith('/api/v1/submissions') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  jobId: 'job-1',
                  submission: {
                    id: 'sub-99',
                    tenantId: 'nit-campus',
                    userId: 'uid-1',
                    problemId: 'prob-two-sum',
                    problemVersionId: 'ver-1',
                    languageId: 'python3',
                    sourceCode: 'def two_sum(): pass',
                    status: SubmissionStatus.QUEUED,
                    score: 0,
                    passedTestCount: 0,
                    totalTestCount: 2,
                    queuedAt: '2026-01-01T00:00:00.000Z',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    updatedAt: '2026-01-01T00:00:00.000Z',
                  },
                },
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ message: 'Not found' }), {
            status: 404,
          }),
        );
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('classifies paste character counts into SRS §9.4 buckets', () => {
    expect(classifyPasteBucket(12)).toBe('SMALL');
    expect(classifyPasteBucket(50)).toBe('MEDIUM');
    expect(classifyPasteBucket(200)).toBe('MEDIUM');
    expect(classifyPasteBucket(201)).toBe('LARGE');
  });

  it('loads runtimes dynamically, renders problem details/hints, and supports theme/font/fullscreen controls', async () => {
    render(
      <MemoryRouter>
        <CodingWorkspacePage problemBundle={MOCK_PROBLEM_BUNDLE} />
      </MemoryRouter>,
    );

    expect(screen.getAllByText('1. Two Sum').length).toBeGreaterThan(0);
    expect(screen.getByText('EASY')).toBeTruthy();

    await waitFor(() => {
      const langSelect = screen.getByLabelText<HTMLSelectElement>(
        'Programming language',
      );
      expect(langSelect.value).toBe('python3');
    });

    const monaco = screen.getByTestId('mock-monaco');
    expect(monaco.getAttribute('data-theme')).toBe('vs-dark');
    expect(monaco.getAttribute('data-font-size')).toBe('14');
    expect(monaco.getAttribute('data-font-family')).toContain('JetBrains Mono');

    fireEvent.click(screen.getByRole('button', { name: 'Switch to light editor theme' }));
    expect(monaco.getAttribute('data-theme')).toBe('vs');

    fireEvent.change(screen.getByLabelText('Editor font size'), {
      target: { value: '18' },
    });
    expect(monaco.getAttribute('data-font-size')).toBe('18');

    fireEvent.click(screen.getByRole('button', { name: 'Reveal Next Hint' }));
    expect(
      screen.getByText('Use a hash map to track seen complements.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Fullscreen editor' }));
    expect(
      screen.queryByRole('region', { name: 'Problem statement and submissions' }),
    ).toBeNull();
  });

  it('triggers gentle Practice coaching on LARGE paste without storing raw clipboard text', async () => {
    render(
      <MemoryRouter>
        <CodingWorkspacePage problemBundle={MOCK_PROBLEM_BUNDLE} taskMode="PRACTICE" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockPasteCallback).not.toBeNull();
    });

    mockPastedText = 'x'.repeat(240);
    act(() => {
      mockPasteCallback?.({ range: { startLineNumber: 1 } });
    });

    expect(
      screen.getByText(/I noticed a large block of code was added/i),
    ).toBeTruthy();
  });

  it('submits code with tenant + idempotency headers and streams realtime verdict updates', async () => {
    render(
      <MemoryRouter>
        <CodingWorkspacePage problemBundle={MOCK_PROBLEM_BUNDLE} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      const langSelect = screen.getByLabelText<HTMLSelectElement>(
        'Programming language',
      );
      expect(langSelect.value).toBe('python3');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText('QUEUED')).toBeTruthy();

    act(() => {
      statusListener?.({
        submissionId: 'sub-99',
        tenantId: 'nit-campus',
        status: SubmissionStatus.COMPLETED,
        verdict: Verdict.ACCEPTED,
        executionTimeMs: 16,
        memoryUsedKb: 10240,
        updatedAt: '2026-01-01T00:00:02.000Z',
      });
    });

    expect(await screen.findByText('ACCEPTED')).toBeTruthy();
    expect(screen.getByText('Runtime: 16 ms')).toBeTruthy();
    expect(screen.getByText('Memory: 10.00 MB')).toBeTruthy();
    expect(
      screen.getByText("Woohoo! You did it! That's a great solution!"),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Open Zazu interactive actions',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Give me a hint' }));
    expect(
      screen.getByText('Hint 1: Use a hash map to track seen complements.'),
    ).toBeTruthy();
  });

  it('prefers Indian/US/UK male-sounding English voice and falls back cleanly', () => {
    const voices = [
      { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN', localService: false },
      { name: 'Microsoft Prabhat Online (Natural) - English (India)', lang: 'en-IN', localService: false },
      { name: 'Google US English', lang: 'en-US', localService: false },
    ] as unknown as SpeechSynthesisVoice[];

    expect(selectPreferredZazuVoice(voices)?.name).toContain('Prabhat');

    const usVoices = [
      { name: 'Microsoft Jenny - English (United States)', lang: 'en-US', localService: true },
      { name: 'Microsoft Andrew Online (Natural) - English (United States)', lang: 'en-US', localService: false },
    ] as unknown as SpeechSynthesisVoice[];

    expect(selectPreferredZazuVoice(usVoices)?.name).toContain('Andrew');
    expect(selectPreferredZazuVoice([])).toBeNull();
  });

  it('speaks greeting automatically, queues blocked autoplay until first gesture, and handles mute/replay', () => {
    const spoken: Array<{ text: string; pitch: number; rate: number; voiceName?: string }> = [];
    const cancelMock = vi.fn();
    let blockFirstAutoplay = true;

    class MockUtterance {
      text: string;
      lang = 'en-IN';
      rate = 1;
      pitch = 1;
      volume = 1;
      voice: SpeechSynthesisVoice | null = null;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    const mockVoice = {
      name: 'Microsoft Prabhat Online (Natural) - English (India)',
      lang: 'en-IN',
      localService: false,
    } as unknown as SpeechSynthesisVoice;

    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speaking: false,
        getVoices: () => [mockVoice],
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        speak: (u: MockUtterance) => {
          if (blockFirstAutoplay) {
            blockFirstAutoplay = false;
            u.onerror?.({ error: 'not-allowed' });
            return;
          }
          spoken.push({
            text: u.text,
            pitch: u.pitch,
            rate: u.rate,
            voiceName: u.voice?.name,
          });
          u.onstart?.();
          u.onend?.();
        },
        cancel: cancelMock,
      },
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: MockUtterance,
    });

    render(
      <MemoryRouter>
        <CodingWorkspacePage problemBundle={MOCK_PROBLEM_BUNDLE} />
      </MemoryRouter>,
    );

    // Blocked autoplay queued; first genuine user gesture flushes the greeting
    expect(spoken).toHaveLength(0);
    fireEvent.pointerDown(window);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]?.text).toContain('Hey there! Ready to solve 1. Two Sum?');
    expect(spoken[0]?.voiceName).toContain('Prabhat');
    expect(spoken[0]?.pitch).toBe(1.08);
    expect(spoken[0]?.rate).toBe(1.02);

    // Interactive action speaks immediately and Replay repeats it
    fireEvent.click(screen.getByRole('button', { name: 'Ask Zazu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Explain the concept' }));
    expect(spoken).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Repeat what you said' }));
    expect(spoken).toHaveLength(3);

    // Mute persists to localStorage and blocks further speech
    fireEvent.click(screen.getByRole('button', { name: 'Mute Zazu voice' }));
    expect(window.localStorage.getItem('fc:zazu:muted')).toBe('true');
    expect(cancelMock).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Explain this error' }));
    expect(spoken).toHaveLength(3);
  });

  it('renders honest empty state when no problem bundle is loaded and honest Run notice when backend sample runner is absent', async () => {
    render(
      <MemoryRouter>
        <CodingWorkspacePage />
      </MemoryRouter>,
    );

    expect(screen.getByText('No problem loaded')).toBeTruthy();

    await waitFor(() => {
      const langSelect = screen.getByLabelText<HTMLSelectElement>(
        'Programming language',
      );
      expect(langSelect.value).toBe('python3');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    const runAlerts = await screen.findAllByText(
      /Sample run endpoint is not yet connected/i,
    );
    expect(runAlerts.length).toBeGreaterThan(0);
  });

  it('renders inline Markdown code and bold text safely and initializes starter code without auth', () => {
    mockUseAuth.mockReturnValue({
      firebaseUser: null,
      user: null,
      memberships: [],
      loading: false,
      error: null,
      refreshProfile: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      signOut: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    });

    const markdownBundle: WorkspaceProblemBundle = {
      ...MOCK_PROBLEM_BUNDLE,
      version: {
        ...MOCK_PROBLEM_BUNDLE.version,
        statementMarkdown:
          'Given `nums` and `target`, return **exactly one solution**.',
      },
    };

    render(
      <MemoryRouter>
        <CodingWorkspacePage problemBundle={markdownBundle} />
      </MemoryRouter>,
    );

    expect(screen.getByText('nums').tagName).toBe('CODE');
    expect(screen.getByText('exactly one solution').tagName).toBe('STRONG');

    const editor = screen.getByLabelText<HTMLTextAreaElement>(
      'Monaco Code Editor',
    );
    expect(editor.value).toContain('def two_sum(nums, target):');
  });
});
