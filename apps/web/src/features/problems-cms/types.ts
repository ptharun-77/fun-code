import {
  CheckerType,
  type CursorPaginationResult,
  DifficultyLevel,
  type Problem,
  ProblemReviewAction,
  ProblemStatus,
  type ProblemVersion,
  ProblemVisibility,
  type PublicProblemSummary,
  type SampleTestCase,
  type TestCaseCategory,
  type TestCaseDefinition,
  type TestSuite,
} from '@fun-code/contracts';

export type CheckerModeValue = 'exact' | 'whitespace' | 'float' | 'sql';

export interface CmsProblemDetailResponse {
  problem: Problem;
  versions: ProblemVersion[];
  activeVersion: ProblemVersion | null;
  draftVersion: ProblemVersion | null;
}

export type CmsProblemListResponse = CursorPaginationResult<PublicProblemSummary>;

export interface LanguageOption {
  id: string;
  label: string;
  shortLabel: string;
  defaultStarter: string;
}

export const CMS_LANGUAGE_OPTIONS: LanguageOption[] = [
  {
    id: 'python-3.12',
    label: 'Python 3.12',
    shortLabel: 'Python',
    defaultStarter:
      'import sys\n\ndef solve() -> None:\n    pass\n\nif __name__ == "__main__":\n    solve()\n',
  },
  {
    id: 'cpp-17',
    label: 'C++17 (GCC)',
    shortLabel: 'C++',
    defaultStarter:
      '#include <iostream>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    return 0;\n}\n',
  },
  {
    id: 'java-21',
    label: 'Java 21',
    shortLabel: 'Java',
    defaultStarter:
      'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n    }\n}\n',
  },
  {
    id: 'node-22',
    label: 'JavaScript (Node 22)',
    shortLabel: 'JavaScript',
    defaultStarter:
      'const fs = require("fs");\n\nfunction solve(input) {\n  // Write your solution here\n}\n\nsolve(fs.readFileSync(0, "utf8"));\n',
  },
  {
    id: 'sqlite-3',
    label: 'SQL (SQLite 3)',
    shortLabel: 'SQL',
    defaultStarter:
      '-- Write a single read-only SELECT query\nSELECT 1;\n',
  },
];

export interface ProblemEditorDraft {
  id?: string;
  problemNumber: string;
  title: string;
  slug: string;
  difficulty: DifficultyLevel;
  visibility: ProblemVisibility;
  status: ProblemStatus;
  tagsInput: string;
  skillsInput: string;
  statementMarkdown: string;
  inputFormat: string;
  outputFormat: string;
  constraintsMarkdown: string;
  sampleTestCases: SampleTestCase[];
  supportedLanguages: string[];
  starterCodeByLanguage: Record<string, string>;
  timeLimitMs: number;
  memoryLimitMb: number;
  checkerMode: CheckerModeValue;
  floatTolerance: number;
  sqlSchema: string;
  sqlSeed: string;
  testCases: TestCaseDefinition[];
  privateEditorialMarkdown: string;
}

export function checkerTypeToMode(type?: CheckerType): CheckerModeValue {
  switch (type) {
    case CheckerType.EXACT:
      return 'exact';
    case CheckerType.FLOAT:
      return 'float';
    case CheckerType.SQL_READONLY:
      return 'sql';
    case CheckerType.WHITESPACE:
    default:
      return 'whitespace';
  }
}

export function modeToCheckerType(mode: CheckerModeValue): CheckerType {
  switch (mode) {
    case 'exact':
      return CheckerType.EXACT;
    case 'float':
      return CheckerType.FLOAT;
    case 'sql':
      return CheckerType.SQL_READONLY;
    case 'whitespace':
    default:
      return CheckerType.WHITESPACE;
  }
}

export type {
  DifficultyLevel,
  Problem,
  ProblemReviewAction,
  ProblemStatus,
  ProblemVersion,
  ProblemVisibility,
  PublicProblemSummary,
  SampleTestCase,
  TestCaseCategory,
  TestCaseDefinition,
  TestSuite,
};
