import { CheckerType, type CheckerConfig, Verdict } from '@fun-code/contracts';

export interface CheckerEvaluationResult {
  passed: boolean;
  verdict: Verdict;
  reason?: string;
}

const DEFAULT_FLOAT_TOLERANCE = 1e-6;

const WRITE_SQL_KEYWORDS = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'CREATE',
  'REPLACE',
  'TRUNCATE',
  'ATTACH',
  'DETACH',
  'PRAGMA',
  'VACUUM',
  'REINDEX',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
  'ANALYZE',
]);

export function checkExactOutput(
  actualOutput: string,
  expectedOutput: string,
): CheckerEvaluationResult {
  const normalizedActual = actualOutput.replace(/\r\n/g, '\n');
  const normalizedExpected = expectedOutput.replace(/\r\n/g, '\n');

  if (normalizedActual === normalizedExpected) {
    return { passed: true, verdict: Verdict.ACCEPTED };
  }
  return {
    passed: false,
    verdict: Verdict.WRONG_ANSWER,
    reason: 'Exact output mismatch',
  };
}

export function checkWhitespaceNormalized(
  actualOutput: string,
  expectedOutput: string,
): CheckerEvaluationResult {
  const normalize = (value: string): string =>
    value
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => line.trim().replace(/\s+/g, ' '))
      .join('\n')
      .trim();

  if (normalize(actualOutput) === normalize(expectedOutput)) {
    return { passed: true, verdict: Verdict.ACCEPTED };
  }
  return {
    passed: false,
    verdict: Verdict.WRONG_ANSWER,
    reason: 'Whitespace-normalized output mismatch',
  };
}

export function checkFloatingPoint(
  actualOutput: string,
  expectedOutput: string,
  epsilon = DEFAULT_FLOAT_TOLERANCE,
): CheckerEvaluationResult {
  const tokenize = (value: string): string[] =>
    value
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);

  const actualTokens = tokenize(actualOutput);
  const expectedTokens = tokenize(expectedOutput);

  if (actualTokens.length !== expectedTokens.length) {
    return {
      passed: false,
      verdict: Verdict.WRONG_ANSWER,
      reason: `Token count mismatch (${actualTokens.length} vs ${expectedTokens.length})`,
    };
  }

  for (let i = 0; i < expectedTokens.length; i += 1) {
    const aToken = actualTokens[i] ?? '';
    const eToken = expectedTokens[i] ?? '';
    const aNum = Number(aToken);
    const eNum = Number(eToken);

    if (!Number.isNaN(aNum) && !Number.isNaN(eNum)) {
      if (!Number.isFinite(aNum) || !Number.isFinite(eNum)) {
        if (aNum !== eNum) {
          return {
            passed: false,
            verdict: Verdict.WRONG_ANSWER,
            reason: `Non-finite float mismatch at token ${i}`,
          };
        }
        continue;
      }

      const diff = Math.abs(aNum - eNum);
      const allowed = Math.max(epsilon, epsilon * Math.abs(eNum));
      if (diff > allowed) {
        return {
          passed: false,
          verdict: Verdict.WRONG_ANSWER,
          reason: `Float mismatch at token ${i}: ${aToken} vs ${eToken}`,
        };
      }
    } else if (aToken !== eToken) {
      return {
        passed: false,
        verdict: Verdict.WRONG_ANSWER,
        reason: `Token mismatch at index ${i}`,
      };
    }
  }

  return { passed: true, verdict: Verdict.ACCEPTED };
}

/**
 * Validates that student SQL contains only a single read-only SELECT/WITH query
 * and blocks DDL/DML/PRAGMA/ATTACH mutations before container execution.
 */
export function validateReadOnlySql(sql: string): {
  valid: boolean;
  reason?: string;
} {
  const withoutComments = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();

  if (!withoutComments) {
    return { valid: false, reason: 'SQL query cannot be empty' };
  }

  // Strip string literals before checking semicolons or keywords
  const withoutLiterals = withoutComments
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:""|[^"])*"/g, '""');

  const trimmedNoTrailingSemi = withoutLiterals.replace(/;\s*$/, '');
  if (trimmedNoTrailingSemi.includes(';')) {
    return {
      valid: false,
      reason: 'Multiple SQL statements are not permitted',
    };
  }

  const tokens = trimmedNoTrailingSemi
    .toUpperCase()
    .split(/[^A-Z0-9_]+/)
    .filter((t) => t.length > 0);

  const firstKeyword = tokens[0];
  if (firstKeyword !== 'SELECT' && firstKeyword !== 'WITH') {
    return {
      valid: false,
      reason: 'Only read-only SELECT or WITH queries are allowed',
    };
  }

  for (const token of tokens) {
    if (WRITE_SQL_KEYWORDS.has(token)) {
      return {
        valid: false,
        reason: `Disallowed SQL keyword "${token}" detected`,
      };
    }
  }

  return { valid: true };
}

export function buildIsolatedSqliteRunnerScript(): string {
  return [
    'import json, sqlite3, sys',
    'with open("/workspace/seed.sql", "r", encoding="utf-8") as f:',
    '    seed_sql = f.read()',
    'with open("/workspace/query.sql", "r", encoding="utf-8") as f:',
    '    student_sql = f.read()',
    'db_path = "/tmp/judge.db"',
    'seed_conn = sqlite3.connect(db_path)',
    'if seed_sql.strip():',
    '    seed_conn.executescript(seed_sql)',
    'seed_conn.commit()',
    'seed_conn.close()',
    'ro_conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)',
    'ro_conn.execute("PRAGMA query_only = ON;")',
    'ALLOWED = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION}',
    'def authorizer(action, _arg1, _arg2, _db, _src):',
    '    return sqlite3.SQLITE_OK if action in ALLOWED else sqlite3.SQLITE_DENY',
    'ro_conn.set_authorizer(authorizer)',
    'cur = ro_conn.execute(student_sql)',
    'cols = [d[0] for d in (cur.description or [])]',
    'rows = [list(r) for r in cur.fetchall()]',
    'print(json.dumps({"columns": cols, "rows": rows}, separators=(",", ":")))',
    'ro_conn.close()',
  ].join('\n');
}

export function checkSqlQueryOutput(
  actualOutput: string,
  expectedOutput: string,
): CheckerEvaluationResult {
  const tryParseJson = (raw: string): string | null => {
    try {
      const parsed: unknown = JSON.parse(raw.trim());
      return JSON.stringify(parsed);
    } catch {
      return null;
    }
  };

  const actualJson = tryParseJson(actualOutput);
  const expectedJson = tryParseJson(expectedOutput);
  if (actualJson !== null && expectedJson !== null) {
    if (actualJson === expectedJson) {
      return { passed: true, verdict: Verdict.ACCEPTED };
    }
    return {
      passed: false,
      verdict: Verdict.WRONG_ANSWER,
      reason: 'SQL query result mismatch',
    };
  }

  return checkWhitespaceNormalized(actualOutput, expectedOutput);
}

export function evaluateTestcaseOutput(
  actualOutput: string,
  expectedOutput: string,
  checkerConfig?: CheckerConfig,
): CheckerEvaluationResult {
  const checkerType = checkerConfig?.type ?? CheckerType.WHITESPACE;

  switch (checkerType) {
    case CheckerType.EXACT:
      return checkExactOutput(actualOutput, expectedOutput);
    case CheckerType.FLOAT:
      return checkFloatingPoint(
        actualOutput,
        expectedOutput,
        checkerConfig?.floatTolerance ?? DEFAULT_FLOAT_TOLERANCE,
      );
    case CheckerType.SQL_READONLY:
      return checkSqlQueryOutput(actualOutput, expectedOutput);
    case CheckerType.WHITESPACE:
    default:
      return checkWhitespaceNormalized(actualOutput, expectedOutput);
  }
}
