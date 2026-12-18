import { Verdict, type RuntimeExecutionSpec } from '@fun-code/contracts';
import type {
  ContainerExecutionResult,
  SandboxWorkspace,
} from './docker-runner.js';
import type { SandboxExecutor } from './sandbox.types.js';

/**
 * Explicit development/CI fallback used ONLY when MOCK_SANDBOX=true and NODE_ENV !== 'production'.
 * Never executes student code on the host Node.js process.
 */
export class MockSandboxRunner implements SandboxExecutor {
  constructor() {
    console.warn(
      '[judge-worker] WARNING: MOCK_SANDBOX=true is enabled. Code execution is mocked and NOT running inside Docker containers.',
    );
  }

  createIsolatedWorkspace(
    submissionId: string,
    languageId: string,
    _sourceCode: string,
  ): Promise<SandboxWorkspace> {
    return Promise.resolve({
      workDir: `/mock-sandbox/${submissionId}/${languageId}`,
      sourceFileName: 'mock',
      cleanup: () => Promise.resolve(),
    });
  }

  compile(
    _workDir: string,
    _runtime: RuntimeExecutionSpec,
  ): Promise<ContainerExecutionResult> {
    return Promise.resolve({
      exitCode: 0,
      stdout: '',
      stderr: '',
      rawStdout: '',
      rawStderr: '',
      timedOut: false,
      oomKilled: false,
      oomStatus: 'not_checked',
      outputLimitExceeded: false,
      runtimeMs: 5,
      memoryKb: 1024,
      verdict: Verdict.ACCEPTED,
    });
  }

  execute(
    _workDir: string,
    _runtime: RuntimeExecutionSpec,
    stdin: string,
  ): Promise<ContainerExecutionResult> {
    return Promise.resolve({
      exitCode: 0,
      stdout: stdin,
      stderr: '',
      rawStdout: stdin,
      rawStderr: '',
      timedOut: false,
      oomKilled: false,
      oomStatus: 'not_checked',
      outputLimitExceeded: false,
      runtimeMs: 10,
      memoryKb: 2048,
      verdict: Verdict.ACCEPTED,
    });
  }

  executeSqlReadOnly(): Promise<ContainerExecutionResult> {
    return Promise.resolve({
      exitCode: 0,
      stdout: '{"columns":[],"rows":[]}',
      stderr: '',
      rawStdout: '{"columns":[],"rows":[]}',
      rawStderr: '',
      timedOut: false,
      oomKilled: false,
      oomStatus: 'not_checked',
      outputLimitExceeded: false,
      runtimeMs: 10,
      memoryKb: 2048,
      verdict: Verdict.ACCEPTED,
    });
  }
}
