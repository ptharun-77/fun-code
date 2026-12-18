import { CheckerType, Verdict } from '@fun-code/contracts';
import { describe, expect, it } from 'vitest';
import {
  MAX_OUTPUT_BYTES,
  sanitizeOutputForStorage,
  stripAnsiSequences,
} from '../sandbox/output-sanitizer.js';
import {
  checkExactOutput,
  checkFloatingPoint,
  checkWhitespaceNormalized,
  evaluateTestcaseOutput,
  validateReadOnlySql,
} from './testcase-checkers.js';

describe('testcase checkers and output sanitizer', () => {
  it('evaluates exact and whitespace-normalized comparisons', () => {
    expect(checkExactOutput('1 2\n', '1 2\n').passed).toBe(true);
    expect(checkExactOutput('1 2 \n', '1 2\n').verdict).toBe(
      Verdict.WRONG_ANSWER,
    );

    expect(
      checkWhitespaceNormalized('  1   2 \r\n 3  \n\n', '1 2\n3').passed,
    ).toBe(true);
    expect(checkWhitespaceNormalized('1 3', '1 2').verdict).toBe(
      Verdict.WRONG_ANSWER,
    );
  });

  it('evaluates floating-point tolerance with default 1e-6 and custom epsilon', () => {
    expect(
      evaluateTestcaseOutput('3.1415926', '3.1415920', {
        type: CheckerType.FLOAT,
      }).passed,
    ).toBe(true);

    expect(
      checkFloatingPoint('3.1416000', '3.1415920').verdict,
    ).toBe(Verdict.WRONG_ANSWER);

    expect(
      checkFloatingPoint('10.005', '10.000', 0.01).passed,
    ).toBe(true);
  });

  it('enforces SQL read-only rules against writes, DDL, PRAGMA, and multi-statements', () => {
    expect(validateReadOnlySql('SELECT id, name FROM users ORDER BY id;').valid).toBe(
      true,
    );
    expect(
      validateReadOnlySql(
        'WITH top_users AS (SELECT id FROM users) SELECT * FROM top_users;',
      ).valid,
    ).toBe(true);

    expect(validateReadOnlySql('DROP TABLE users;').valid).toBe(false);
    expect(
      validateReadOnlySql("INSERT INTO users VALUES (1, 'attacker');").valid,
    ).toBe(false);
    expect(validateReadOnlySql('UPDATE users SET name = "x";').valid).toBe(
      false,
    );
    expect(validateReadOnlySql('DELETE FROM users;').valid).toBe(false);
    expect(validateReadOnlySql('PRAGMA table_info(users);').valid).toBe(false);
    expect(
      validateReadOnlySql('SELECT 1; DROP TABLE users;').valid,
    ).toBe(false);
  });

  it('strips ANSI escape sequences, neutralizes script/HTML payloads, and enforces 64 KB cap', () => {
    const dirty =
      '\x1B[31mError:\x1B[0m <script>alert(1)</script><img src=x onerror=alert(2)>';
    expect(stripAnsiSequences(dirty)).not.toContain('\x1B[');

    const safe = sanitizeOutputForStorage(dirty);
    expect(safe).not.toContain('<script>');
    expect(safe).not.toContain('onerror=');
    expect(safe).toContain('&lt;img');

    const huge = 'X'.repeat(MAX_OUTPUT_BYTES + 1024);
    const bounded = sanitizeOutputForStorage(huge);
    expect(Buffer.byteLength(bounded, 'utf8')).toBeLessThanOrEqual(
      MAX_OUTPUT_BYTES,
    );
  });
});
