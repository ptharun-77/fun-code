export type AiTaskMode =
  | 'PRACTICE'
  | 'ASSIGNMENT'
  | 'ASSESSMENT'
  | 'CONTEST'
  | 'INTERVIEW';

export type AiPolicyLevel = 'DISABLED' | 'GUIDED' | 'DEBUG_ONLY' | 'FULL';

export type AiActionType =
  | 'EXPLAIN_PROBLEM'
  | 'PROGRESSIVE_HINT'
  | 'SOCRATIC_COACH'
  | 'DEBUG_CODE'
  | 'EXPLAIN_CODE'
  | 'VISUALIZE'
  | 'COMPLEXITY_COACH'
  | 'COPY_PASTE_COACH'
  | 'REFLECTION_COACH';

export interface VisualizationStepPointer {
  name: string;
  index: number;
  label?: string;
}

export interface VisualizationStep {
  stepNumber: number;
  description: string;
  array?: Array<number | string | boolean | null>;
  pointers?: VisualizationStepPointer[];
  highlights?: number[];
  variables?: Record<string, string | number | boolean | null>;
}

export interface VisualizationPayload {
  type: 'ARRAY_POINTERS' | 'TREE' | 'GRAPH' | 'DP_TABLE' | 'RECURSION';
  title: string;
  steps: VisualizationStep[];
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  action: AiActionType;
  contentMarkdown: string;
  hintLevel: number;
  hintLevelLabel: string;
  solutionDisclosure?: boolean;
  visualizationPayload?: VisualizationPayload;
  feedback?: 'up' | 'down';
  createdAt: string;
}

export interface QuickActionCard {
  id: string;
  label: string;
  description: string;
  action: AiActionType;
  prompt: string;
}

export const HINT_LEVEL_LABELS: Record<number, string> = {
  1: 'No Hint',
  2: 'Concept Hint',
  3: 'Direction Hint',
  4: 'Pseudocode',
  5: 'Partial Skeleton',
  6: 'Debug Guidance',
  7: 'Detailed Explanation',
  8: 'Full Solution',
};

export const TASK_MODE_LABELS: Record<AiTaskMode, string> = {
  PRACTICE: 'Practice Mode',
  ASSIGNMENT: 'Assignment Mode',
  ASSESSMENT: 'Timed Assessment',
  CONTEST: 'Live Contest',
  INTERVIEW: 'Interview Mode',
};

export const QUICK_ACTIONS: readonly QuickActionCard[] = [
  {
    id: 'explain',
    label: 'Explain Problem',
    description: 'Break down the statement and constraints simply.',
    action: 'EXPLAIN_PROBLEM',
    prompt: 'Can you explain this problem and its constraints in simple terms?',
  },
  {
    id: 'hints',
    label: 'Hints',
    description: 'Get the next step on the 8-level hint ladder.',
    action: 'PROGRESSIVE_HINT',
    prompt: 'Give me the next progressive hint without spoiling the answer.',
  },
  {
    id: 'debug',
    label: 'Debug Code',
    description: 'Spot edge cases or logic bugs in your attempt.',
    action: 'DEBUG_CODE',
    prompt: 'Can you help me debug my current code and spot any edge cases?',
  },
  {
    id: 'visualize',
    label: 'Visualize',
    description: 'Step through arrays, pointers, and state changes.',
    action: 'VISUALIZE',
    prompt: 'Visualize Two Sum on array [2, 7, 11, 15] with target 9.',
  },
  {
    id: 'complexity',
    label: 'Complexity',
    description: 'Analyze time and space complexity trade-offs.',
    action: 'COMPLEXITY_COACH',
    prompt: 'Help me analyze the time and space complexity of my approach.',
  },
  {
    id: 'similar',
    label: 'Similar Problems',
    description: 'Discover related concepts to strengthen mastery.',
    action: 'SOCRATIC_COACH',
    prompt: 'Suggest similar practice patterns and guiding questions to master this topic.',
  },
] as const;

export const TWO_SUM_DEMO_VISUALIZATION: VisualizationPayload = {
  type: 'ARRAY_POINTERS',
  title: 'Two Sum — Pointer Walk (Target = 9)',
  steps: [
    {
      stepNumber: 1,
      description: 'Start with i = 0 (value 2). Check if complement 9 - 2 = 7 is in the array.',
      array: [2, 7, 11, 15],
      pointers: [{ name: 'i', index: 0, label: '2' }],
      highlights: [0],
      variables: { target: 9, current: 2, needed: 7 },
    },
    {
      stepNumber: 2,
      description: 'Advance j = 1 (value 7). Compare nums[0] + nums[1] = 2 + 7 = 9.',
      array: [2, 7, 11, 15],
      pointers: [
        { name: 'i', index: 0, label: '2' },
        { name: 'j', index: 1, label: '7' },
      ],
      highlights: [0, 1],
      variables: { target: 9, sum: '2 + 7 = 9', match: true },
    },
    {
      stepNumber: 3,
      description: 'Target reached! Return indices [0, 1].',
      array: [2, 7, 11, 15],
      pointers: [
        { name: 'i', index: 0, label: 'done' },
        { name: 'j', index: 1, label: 'done' },
      ],
      highlights: [0, 1],
      variables: { target: 9, result: '[0, 1]' },
    },
  ],
};

export const INITIAL_WELCOME_MESSAGES: readonly AiChatMessage[] = [
  {
    id: 'welcome-1',
    role: 'assistant',
    action: 'EXPLAIN_PROBLEM',
    contentMarkdown:
      'Hi! I’m your FUN CODE AI Coach. Ask me for a hint, paste a question about your code, or click **Visualize** to walk through **Two Sum** step by step.',
    hintLevel: 2,
    hintLevelLabel: 'Concept Hint',
    createdAt: new Date().toISOString(),
  },
];
