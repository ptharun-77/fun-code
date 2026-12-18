import type { RuntimeExecutionSpec } from '@fun-code/contracts';
import type {
  ContainerExecutionResult,
  SandboxWorkspace,
} from './docker-runner.js';

export interface SandboxExecutor {
  createIsolatedWorkspace(
    submissionId: string,
    languageId: string,
    sourceCode: string,
    extraFiles?: Record<string, string>,
  ): Promise<SandboxWorkspace>;
  compile(
    workDir: string,
    runtime: RuntimeExecutionSpec,
    timeoutMs: number,
    memoryLimitMb: number,
  ): Promise<ContainerExecutionResult>;
  execute(
    workDir: string,
    runtime: RuntimeExecutionSpec,
    stdin: string,
    timeoutMs: number,
    memoryLimitMb: number,
  ): Promise<ContainerExecutionResult>;
  executeSqlReadOnly(
    submissionId: string,
    sqlQuery: string,
    seedSql: string,
    dockerImage: string,
    timeoutMs: number,
    memoryLimitMb: number,
  ): Promise<ContainerExecutionResult>;
}
