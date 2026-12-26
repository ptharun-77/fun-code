export interface LearningLesson {
  lessonId: string;
  title: string;
  completed: boolean;
  durationMinutes?: number;
}

export interface LearningModule {
  moduleId: string;
  title: string;
  lessons: LearningLesson[];
}

export interface StudyPlanCardData {
  id: string;
  title: string;
  category:
    | 'DSA Foundations'
    | 'Arrays/Strings'
    | 'Trees/Graphs'
    | 'DP'
    | 'SQL'
    | 'Interview Prep';
  description: string;
  progressPercent: number;
  modules: LearningModule[];
}

export type AssignmentStatus = 'Due Soon' | 'Submitted' | 'Late' | 'Graded';

export interface AssignmentItem {
  id: string;
  title: string;
  dueLabel: string;
  status: AssignmentStatus;
  aiPolicy: 'DISABLED' | 'GUIDED' | 'DEBUG_ONLY' | 'FULL';
  problems: Array<{ id: string; title: string; solved: boolean }>;
}

export interface AssessmentRunnerQuestion {
  questionId: string;
  type: 'MCQ' | 'CODING' | 'OUTPUT_PREDICTION';
  prompt: string;
  options?: string[];
}

export const DEMO_STUDY_PLANS: readonly StudyPlanCardData[] = [
  {
    id: 'plan-dsa',
    title: 'DSA Foundations',
    category: 'DSA Foundations',
    description: 'Core complexity analysis, recursion, and fundamental problem solving.',
    progressPercent: 60,
    modules: [
      {
        moduleId: 'm1',
        title: 'Big-O & Complexity',
        lessons: [
          { lessonId: 'l1', title: 'Time & Space Complexity Basics', completed: true, durationMinutes: 15 },
          { lessonId: 'l2', title: 'Analyzing Nested Loops', completed: true, durationMinutes: 12 },
          { lessonId: 'l3', title: 'Amortized Analysis Intro', completed: false, durationMinutes: 18 },
        ],
      },
    ],
  },
  {
    id: 'plan-arrays',
    title: 'Arrays/Strings',
    category: 'Arrays/Strings',
    description: 'Two pointers, sliding window, prefix sums, and hash map patterns.',
    progressPercent: 40,
    modules: [
      {
        moduleId: 'm2',
        title: 'Two Pointers & Hashing',
        lessons: [
          { lessonId: 'l4', title: 'Two Sum Pattern', completed: true, durationMinutes: 20 },
          { lessonId: 'l5', title: 'Sliding Window Template', completed: false, durationMinutes: 25 },
        ],
      },
    ],
  },
  {
    id: 'plan-trees',
    title: 'Trees/Graphs',
    category: 'Trees/Graphs',
    description: 'BFS, DFS, shortest paths, topological sort, and tree traversals.',
    progressPercent: 25,
    modules: [
      {
        moduleId: 'm3',
        title: 'Traversals',
        lessons: [
          { lessonId: 'l6', title: 'Inorder / Preorder / Postorder', completed: true, durationMinutes: 18 },
          { lessonId: 'l7', title: 'BFS Level Order', completed: false, durationMinutes: 20 },
        ],
      },
    ],
  },
  {
    id: 'plan-dp',
    title: 'DP',
    category: 'DP',
    description: 'Memoization, tabulation, knapsack, and state transition design.',
    progressPercent: 10,
    modules: [
      {
        moduleId: 'm4',
        title: '1D Dynamic Programming',
        lessons: [
          { lessonId: 'l8', title: 'Climbing Stairs & Fibonacci', completed: false, durationMinutes: 22 },
        ],
      },
    ],
  },
  {
    id: 'plan-sql',
    title: 'SQL',
    category: 'SQL',
    description: 'Joins, aggregations, window functions, and query optimization.',
    progressPercent: 50,
    modules: [
      {
        moduleId: 'm5',
        title: 'Joins & Subqueries',
        lessons: [
          { lessonId: 'l9', title: 'INNER vs LEFT JOIN', completed: true, durationMinutes: 15 },
          { lessonId: 'l10', title: 'Window Functions', completed: false, durationMinutes: 20 },
        ],
      },
    ],
  },
  {
    id: 'plan-interview',
    title: 'Interview Prep',
    category: 'Interview Prep',
    description: 'Curated mock problems, communication rubrics, and timed drills.',
    progressPercent: 30,
    modules: [
      {
        moduleId: 'm6',
        title: 'Mock Rounds',
        lessons: [
          { lessonId: 'l11', title: 'Problem Clarification Checklist', completed: true, durationMinutes: 10 },
          { lessonId: 'l12', title: 'Timed Coding Simulation', completed: false, durationMinutes: 45 },
        ],
      },
    ],
  },
] as const;

export const DEMO_ASSIGNMENTS: readonly AssignmentItem[] = [
  {
    id: 'a1',
    title: 'Week 2: Arrays & Hashing Lab',
    dueLabel: 'Due in 2 days',
    status: 'Due Soon',
    aiPolicy: 'GUIDED',
    problems: [
      { id: 'p1', title: 'Two Sum', solved: true },
      { id: 'p2', title: 'Valid Anagram', solved: false },
    ],
  },
  {
    id: 'a2',
    title: 'Week 1: Complexity Check-in',
    dueLabel: 'Submitted',
    status: 'Graded',
    aiPolicy: 'FULL',
    problems: [{ id: 'p3', title: 'Binary Search', solved: true }],
  },
] as const;

export const DEMO_ASSESSMENT_QUESTIONS: readonly AssessmentRunnerQuestion[] = [
  {
    questionId: 'q1',
    type: 'MCQ',
    prompt: 'What is the time complexity of Binary Search on a sorted array of size n?',
    options: ['O(n)', 'O(log n)', 'O(n log n)', 'O(1)'],
  },
  {
    questionId: 'q2',
    type: 'MCQ',
    prompt: 'Which data structure uses LIFO (Last-In, First-Out) ordering?',
    options: ['Queue', 'Stack', 'Heap', 'Hash Table'],
  },
  {
    questionId: 'q3',
    type: 'CODING',
    prompt: 'Implement Two Sum returning the indices of two numbers that add up to target.',
  },
] as const;
