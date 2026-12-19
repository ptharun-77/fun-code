import { Verdict, type RuntimeExecutionSpec } from '@fun-code/contracts';
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { buildIsolatedSqliteRunnerScript } from '../checkers/testcase-checkers.js';
import {
  MAX_OUTPUT_BYTES,
  sanitizeOutputForStorage,
  stripAnsiSequences,
} from './output-sanitizer.js';

export interface DockerRunArgsOptions {
  containerName: string;
  image: string;
  workDir: string;
  mountMode: 'ro' | 'rw';
  memoryLimitMb: number;
  command: string;
  extraMounts?: Array<{
    hostPath: string;
    containerPath: string;
    mode: 'ro' | 'rw';
  }>;
}

export interface ContainerCleanupResult {
  removed: boolean;
  alreadyRemoved: boolean;
  error?: string;
}

export type OomCheckStatus =
  | 'confirmed_oom'
  | 'confirmed_not_oom'
  | 'unknown'
  | 'not_checked';

export interface ContainerEventWatcher {
  getOomStatus: () => Promise<OomCheckStatus>;
  wasDestroyed: () => boolean;
  stop: () => void;
}

export interface ContainerExecutionResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  rawStdout: string;
  rawStderr: string;
  timedOut: boolean;
  oomKilled: boolean;
  oomStatus: OomCheckStatus;
  outputLimitExceeded: boolean;
  runtimeMs: number;
  memoryKb: number;
  verdict: Verdict;
  cleanupResult?: ContainerCleanupResult;
}

export interface SandboxWorkspace {
  workDir: string;
  sourceFileName: string;
  cleanup: () => Promise<void>;
}

/**
 * Least-privilege host & container permissions for UID 65534 execution:
 * - Source workspace dir: 0o711 (owner rwx, UID 65534 traverse-only, no dir listing)
 * - Source/input files: 0o444 (read-only for all)
 * - Compiled build output uses an isolated Docker volume initialized to 65534:65534 mode 0o700,
 *   mounted :rw only during compile and :ro during runtime execution.
 */
export const WORKSPACE_DIR_READONLY_MODE = 0o711;
export const WORKSPACE_FILE_READONLY_MODE = 0o444;
export const CONTAINER_UID_GID = '65534:65534';

const ALREADY_REMOVED_PATTERN =
  /no such container|no such volume|removal of container .* is already in progress/i;
const VOLUME_IN_USE_PATTERN = /volume is in use/i;
const VOLUME_REMOVE_RETRY_DELAYS_MS = [50, 100, 200, 400] as const;

export const MANDATORY_DOCKER_SECURITY_FLAGS = [
  '--rm',
  '--network=none',
  '--read-only',
  '--tmpfs',
  '/tmp:rw,noexec,nosuid,size=32m',
  '--cpus=0.5',
  '--pids-limit=32',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
  `--user=${CONTAINER_UID_GID}`,
] as const;

export function buildDockerRunArgs(options: DockerRunArgsOptions): string[] {
  const memoryMb = Math.max(16, Math.floor(options.memoryLimitMb));
  const extraMountArgs: string[] = [];
  for (const mount of options.extraMounts ?? []) {
    extraMountArgs.push(
      '-v',
      `${mount.hostPath}:${mount.containerPath}:${mount.mode}`,
    );
  }

  return [
    'run',
    '--rm',
    '--name',
    options.containerName,
    '-i',
    '--network=none',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=32m',
    `--memory=${memoryMb}m`,
    `--memory-swap=${memoryMb}m`,
    '--cpus=0.5',
    '--pids-limit=32',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    `--user=${CONTAINER_UID_GID}`,
    '-v',
    `${options.workDir}:/workspace:${options.mountMode}`,
    ...extraMountArgs,
    options.image,
    'sh',
    '-c',
    `cd /workspace && ${options.command}`,
  ];
}

export function resolveSourceFileName(languageId: string): string {
  const lower = languageId.toLowerCase();
  if (lower.startsWith('python')) return 'main.py';
  if (lower.startsWith('node') || lower.startsWith('js')) return 'main.js';
  if (lower.startsWith('typescript') || lower.startsWith('ts')) return 'main.ts';
  if (lower.startsWith('cpp') || lower.startsWith('c++')) return 'main.cpp';
  if (lower.startsWith('java')) return 'Main.java';
  if (lower.startsWith('sql')) return 'query.sql';
  return 'main.txt';
}

function shellQuotePosix(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export class DockerSandboxRunner {
  private readonly workspaceBuildVolumes = new Map<string, string>();

  constructor(
    private readonly dockerBin = 'docker',
    private readonly maxOutputBytes = MAX_OUTPUT_BYTES,
  ) {}

  private sanitizedDockerEnv(): NodeJS.ProcessEnv {
    return {
      PATH: process.env['PATH'] ?? '',
      SystemRoot: process.env['SystemRoot'] ?? '',
      DOCKER_HOST: process.env['DOCKER_HOST'] ?? '',
      HOME: process.env['HOME'] ?? '',
      USERPROFILE: process.env['USERPROFILE'] ?? '',
    };
  }

  async createIsolatedWorkspace(
    submissionId: string,
    languageId: string,
    sourceCode: string,
    extraFiles?: Record<string, string>,
  ): Promise<SandboxWorkspace> {
    const safePrefix = submissionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
    const workDir = await mkdtemp(
      path.join(os.tmpdir(), `funcode-${safePrefix || 'job'}-`),
    );

    try {
      const sourceFileName = resolveSourceFileName(languageId);
      const sourcePath = path.join(workDir, sourceFileName);
      await writeFile(sourcePath, sourceCode, {
        encoding: 'utf8',
        mode: WORKSPACE_FILE_READONLY_MODE,
      });

      if (extraFiles) {
        for (const [fileName, content] of Object.entries(extraFiles)) {
          const cleanName = path.basename(fileName);
          await writeFile(path.join(workDir, cleanName), content, {
            encoding: 'utf8',
            mode: WORKSPACE_FILE_READONLY_MODE,
          });
        }
      }

      await chmod(workDir, WORKSPACE_DIR_READONLY_MODE);

      return {
        workDir,
        sourceFileName,
        cleanup: async () => {
          const buildVolume = this.workspaceBuildVolumes.get(workDir);
          let dirError: Error | undefined;
          try {
            await this.removeWorkspaceDir(workDir);
          } catch (error: unknown) {
            dirError =
              error instanceof Error ? error : new Error(String(error));
          }

          if (buildVolume) {
            try {
              const volResult = await this.removeBuildVolume(buildVolume);
              if (
                (volResult.removed || volResult.alreadyRemoved) &&
                this.workspaceBuildVolumes.get(workDir) === buildVolume
              ) {
                this.workspaceBuildVolumes.delete(workDir);
              }
            } catch (volError: unknown) {
              if (dirError === undefined) {
                throw volError;
              }
            }
          }

          if (dirError !== undefined) {
            throw dirError;
          }
        },
      };
    } catch (error: unknown) {
      await rm(workDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
      throw error;
    }
  }

  async compile(
    workDir: string,
    runtime: RuntimeExecutionSpec,
    timeoutMs: number,
    memoryLimitMb: number,
  ): Promise<ContainerExecutionResult> {
    if (!runtime.compileCmd) {
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        rawStdout: '',
        rawStderr: '',
        timedOut: false,
        oomKilled: false,
        oomStatus: 'not_checked',
        outputLimitExceeded: false,
        runtimeMs: 0,
        memoryKb: 0,
        verdict: Verdict.ACCEPTED,
      };
    }

    const sourceFileName = await this.findPrimarySourceFile(workDir);
    const quotedFile = shellQuotePosix(sourceFileName);
    const compilePipeline = [
      `cp /workspace-src/${quotedFile} /workspace/${quotedFile}`,
      `chmod 0444 /workspace/${quotedFile}`,
      runtime.compileCmd,
    ].join(' && ');

    const previousVolume = this.workspaceBuildVolumes.get(workDir);
    if (previousVolume) {
      await this.cleanupRegisteredBuildVolume(workDir, previousVolume);
    }

    // Create an isolated Docker build volume owned by 65534:65534 with mode 0700.
    // Source workspace stays 0o711 on host and mounted :ro at /workspace-src.
    const buildVolume = `funcode-build-${randomUUID().slice(0, 12)}`;
    await this.createBuildVolume(buildVolume);

    let result: ContainerExecutionResult;
    try {
      this.registerBuildVolume(workDir, buildVolume);
      await this.initializeOwnedBuildVolume(buildVolume, runtime.dockerImage);

      result = await this.runContainer({
        image: runtime.dockerImage,
        workDir: buildVolume,
        mountMode: 'rw',
        extraMounts: [
          {
            hostPath: workDir,
            containerPath: '/workspace-src',
            mode: 'ro',
          },
        ],
        command: compilePipeline,
        stdin: '',
        timeoutMs: Math.max(timeoutMs, 5000),
        memoryLimitMb: Math.max(memoryLimitMb, 256),
      });
    } catch (error: unknown) {
      await this.cleanupRegisteredBuildVolume(workDir, buildVolume);
      throw error;
    }

    let finalResult: ContainerExecutionResult;
    if (result.timedOut) {
      finalResult = { ...result, verdict: Verdict.TLE };
    } else if (result.outputLimitExceeded) {
      finalResult = { ...result, verdict: Verdict.OUTPUT_LIMIT };
    } else if (result.oomKilled) {
      finalResult = { ...result, verdict: Verdict.MLE };
    } else if (result.oomStatus !== 'confirmed_not_oom' && result.exitCode !== 0) {
      finalResult = { ...result, verdict: Verdict.SYSTEM_ERROR };
    } else if (result.exitCode !== 0) {
      finalResult = { ...result, verdict: Verdict.COMPILE_ERROR };
    } else {
      finalResult = { ...result, verdict: Verdict.ACCEPTED };
    }

    if (finalResult.verdict !== Verdict.ACCEPTED) {
      await this.cleanupRegisteredBuildVolume(workDir, buildVolume);
    }

    return finalResult;
  }

  async execute(
    workDir: string,
    runtime: RuntimeExecutionSpec,
    stdin: string,
    timeoutMs: number,
    memoryLimitMb: number,
  ): Promise<ContainerExecutionResult> {
    const buildVolume = this.workspaceBuildVolumes.get(workDir);
    const targetMount = buildVolume ?? workDir;
    return this.runContainer({
      image: runtime.dockerImage,
      workDir: targetMount,
      mountMode: 'ro',
      command: runtime.runCmd,
      stdin,
      timeoutMs,
      memoryLimitMb,
    });
  }

  async executeSqlReadOnly(
    submissionId: string,
    sqlQuery: string,
    seedSql: string,
    dockerImage: string,
    timeoutMs: number,
    memoryLimitMb: number,
  ): Promise<ContainerExecutionResult> {
    const workspace = await this.createIsolatedWorkspace(
      submissionId,
      'sql',
      sqlQuery,
      {
        'seed.sql': seedSql,
        'runner.py': buildIsolatedSqliteRunnerScript(),
      },
    );

    try {
      return await this.runContainer({
        image: dockerImage,
        workDir: workspace.workDir,
        mountMode: 'ro',
        command: 'python3 /workspace/runner.py',
        stdin: '',
        timeoutMs,
        memoryLimitMb,
      });
    } finally {
      await workspace.cleanup();
    }
  }

  private async findPrimarySourceFile(workDir: string): Promise<string> {
    const entries = await readdir(workDir);
    const primary = entries.find((name) => name.length > 0);
    if (!primary) {
      throw new Error(`No source file found in workspace "${workDir}"`);
    }
    return primary;
  }

  protected async createBuildVolume(volumeName: string): Promise<void> {
    await this.runSimpleDockerCommand(['volume', 'create', volumeName]);
  }

  protected registerBuildVolume(workDir: string, volumeName: string): void {
    this.workspaceBuildVolumes.set(workDir, volumeName);
  }

  protected async initializeOwnedBuildVolume(
    volumeName: string,
    image: string,
  ): Promise<void> {
    // Static non-student initialization: restrict volume to 65534:65534 mode 0700
    await this.runSimpleDockerCommand([
      'run',
      '--rm',
      '--network=none',
      '--read-only',
      '--cap-drop=ALL',
      '--cap-add=CHOWN',
      '--cap-add=FOWNER',
      '--security-opt=no-new-privileges',
      '-v',
      `${volumeName}:/workspace`,
      image,
      'sh',
      '-c',
      `chown ${CONTAINER_UID_GID} /workspace && chmod 0700 /workspace`,
    ]);
  }

  private async cleanupRegisteredBuildVolume(
    workDir: string,
    volumeName: string,
  ): Promise<ContainerCleanupResult> {
    const result = await this.removeBuildVolume(volumeName);
    if (
      (result.removed || result.alreadyRemoved) &&
      this.workspaceBuildVolumes.get(workDir) === volumeName
    ) {
      this.workspaceBuildVolumes.delete(workDir);
    }
    return result;
  }

  private async runSimpleDockerCommand(args: string[]): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let stderrText = '';
      const child = this.spawnDocker(args, ['ignore', 'ignore', 'pipe']);
      child.stderr?.on('data', (chunk: Buffer) => {
        stderrText += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        reject(err);
      });
      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              stderrText.trim() ||
                `docker ${args[0] ?? ''} exited with code ${String(code)}`,
            ),
          );
        }
      });
    });
  }

  protected spawnDocker(
    args: string[],
    stdio: Parameters<typeof spawn>[2]['stdio'],
  ): ChildProcess {
    return spawn(this.dockerBin, args, {
      stdio,
      env: this.sanitizedDockerEnv(),
    });
  }

  protected startContainerEventWatcher(
    containerName: string,
  ): ContainerEventWatcher {
    const sinceEpochSec = Math.floor(Date.now() / 1000) - 2;
    const watcherState = {
      oomObserved: false,
      dieObserved: false,
      destroyObserved: false,
      streamErrored: false,
      unexpectedExit: false,
      stopRequested: false,
    };
    let lineBuffer = '';
    const waiters: Array<() => void> = [];

    const notifyWaiters = (): void => {
      for (const cb of [...waiters]) {
        cb();
      }
    };

    const handleEventAction = (rawAction: string): void => {
      const action = rawAction.trim();
      if (!action) {
        return;
      }
      if (action === 'oom') {
        watcherState.oomObserved = true;
        notifyWaiters();
      } else if (action === 'die') {
        watcherState.dieObserved = true;
        notifyWaiters();
      } else if (action === 'destroy') {
        watcherState.destroyObserved = true;
        notifyWaiters();
      }
    };

    let evChild: ChildProcess | null = null;
    try {
      evChild = this.spawnDocker(
        [
          'events',
          '--since',
          String(sinceEpochSec),
          '--filter',
          `container=${containerName}`,
          '--filter',
          'type=container',
          '--format',
          '{{.Action}}',
        ],
        ['ignore', 'pipe', 'ignore'],
      );

      evChild.stdout?.on('data', (chunk: Buffer) => {
        lineBuffer += chunk.toString('utf8');
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          handleEventAction(rawLine);
        }
      });

      evChild.stdout?.on('end', () => {
        if (lineBuffer.trim().length > 0) {
          const remaining = lineBuffer;
          lineBuffer = '';
          handleEventAction(remaining);
        }
      });

      evChild.stdout?.on('error', () => {
        if (!watcherState.stopRequested) {
          watcherState.streamErrored = true;
          notifyWaiters();
        }
      });

      evChild.on('error', () => {
        if (!watcherState.stopRequested) {
          watcherState.streamErrored = true;
          notifyWaiters();
        }
      });

      evChild.on('close', () => {
        if (!watcherState.stopRequested) {
          watcherState.unexpectedExit = true;
          notifyWaiters();
        }
      });
    } catch {
      watcherState.streamErrored = true;
    }

    const stop = (): void => {
      watcherState.stopRequested = true;
      notifyWaiters();
      if (!evChild) {
        return;
      }
      evChild.stdout?.removeAllListeners();
      evChild.stdout?.destroy();
      evChild.stderr?.removeAllListeners();
      evChild.stderr?.destroy();
      evChild.removeAllListeners();
      evChild.on('error', () => undefined);
      if (evChild.exitCode === null && evChild.signalCode === null && !evChild.killed) {
        evChild.kill('SIGKILL');
      }
    };

    const resolveCurrentStatus = (): OomCheckStatus | null => {
      if (watcherState.oomObserved) {
        return 'confirmed_oom';
      }
      if (
        watcherState.streamErrored ||
        watcherState.unexpectedExit ||
        watcherState.stopRequested
      ) {
        return 'unknown';
      }
      // Confirmed non-OOM requires full --rm termination lifecycle (die + destroy)
      if (watcherState.dieObserved && watcherState.destroyObserved) {
        return 'confirmed_not_oom';
      }
      return null;
    };

    const getOomStatus = async (): Promise<OomCheckStatus> => {
      const immediate = resolveCurrentStatus();
      if (immediate !== null) {
        return immediate;
      }

      // Allow Docker daemon event stream to flush `oom`/`die`/`destroy` after `docker run` closes
      await new Promise<void>((resolve) => {
        let settled = false;
        const onWake = (): void => {
          if (settled || resolveCurrentStatus() === null) {
            return;
          }
          settled = true;
          clearTimeout(timer);
          const idx = waiters.indexOf(onWake);
          if (idx !== -1) {
            waiters.splice(idx, 1);
          }
          resolve();
        };
        const timer = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          const idx = waiters.indexOf(onWake);
          if (idx !== -1) {
            waiters.splice(idx, 1);
          }
          resolve();
        }, 750);
        waiters.push(onWake);
      });

      return resolveCurrentStatus() ?? 'unknown';
    };

    const wasDestroyed = (): boolean => watcherState.destroyObserved;

    return { getOomStatus, wasDestroyed, stop };
  }

  protected async removeWorkspaceDir(workDir: string): Promise<void> {
    await chmod(workDir, WORKSPACE_DIR_READONLY_MODE).catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  }

  protected async removeBuildVolume(
    volumeName: string,
  ): Promise<ContainerCleanupResult> {
    return this.removeDockerResource('volume', volumeName);
  }

  protected async removeContainer(
    containerName: string,
  ): Promise<ContainerCleanupResult> {
    return this.removeDockerResource('container', containerName);
  }

  private async removeDockerResource(
    kind: 'container' | 'volume',
    resourceName: string,
  ): Promise<ContainerCleanupResult> {
    if (kind === 'container') {
      return this.executeSingleDockerRemove(kind, resourceName, true);
    }

    const maxRetries = VOLUME_REMOVE_RETRY_DELAYS_MS.length;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const isLastAttempt = attempt === maxRetries;
      const result = await this.executeSingleDockerRemove(
        kind,
        resourceName,
        false,
      );

      if (result.removed || result.alreadyRemoved) {
        return result;
      }

      const isVolumeInUse = VOLUME_IN_USE_PATTERN.test(result.error ?? '');
      if (!isVolumeInUse || isLastAttempt) {
        console.error(
          `[DockerSandboxRunner] Failed to remove ${kind} "${resourceName}": ${result.error ?? 'Unknown error'}`,
        );
        return result;
      }

      const delayMs = VOLUME_REMOVE_RETRY_DELAYS_MS[attempt] ?? 400;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs);
      });
    }

    return {
      removed: false,
      alreadyRemoved: false,
      error: 'Exceeded volume removal retry attempts',
    };
  }

  private async executeSingleDockerRemove(
    kind: 'container' | 'volume',
    resourceName: string,
    logFailure: boolean,
  ): Promise<ContainerCleanupResult> {
    const args =
      kind === 'volume'
        ? ['volume', 'rm', '-f', resourceName]
        : ['rm', '-f', resourceName];

    return new Promise<ContainerCleanupResult>((resolve) => {
      let settled = false;
      let stderrText = '';
      const finish = (result: ContainerCleanupResult): void => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };

      try {
        const remover = this.spawnDocker(args, ['ignore', 'ignore', 'pipe']);

        remover.stderr?.on('data', (chunk: Buffer) => {
          stderrText += chunk.toString('utf8');
        });

        remover.on('error', (error: Error) => {
          const reason = error.message;
          if (logFailure) {
            console.error(
              `[DockerSandboxRunner] Failed to remove ${kind} "${resourceName}": ${reason}`,
            );
          }
          finish({ removed: false, alreadyRemoved: false, error: reason });
        });

        remover.on('close', (code) => {
          if (code === 0) {
            finish({ removed: true, alreadyRemoved: false });
            return;
          }

          const trimmed = stderrText.trim();
          if (ALREADY_REMOVED_PATTERN.test(trimmed)) {
            finish({ removed: true, alreadyRemoved: true });
            return;
          }

          const reason =
            trimmed || `docker ${args.join(' ')} exited with code ${String(code)}`;
          if (logFailure) {
            console.error(
              `[DockerSandboxRunner] Failed to remove ${kind} "${resourceName}": ${reason}`,
            );
          }
          finish({ removed: false, alreadyRemoved: false, error: reason });
        });
      } catch (error: unknown) {
        const reason =
          error instanceof Error ? error.message : 'Unknown spawn error';
        if (logFailure) {
          console.error(
            `[DockerSandboxRunner] Failed to remove ${kind} "${resourceName}": ${reason}`,
          );
        }
        finish({ removed: false, alreadyRemoved: false, error: reason });
      }
    });
  }

  private async runContainer(params: {
    image: string;
    workDir: string;
    mountMode: 'ro' | 'rw';
    extraMounts?: Array<{
      hostPath: string;
      containerPath: string;
      mode: 'ro' | 'rw';
    }>;
    command: string;
    stdin: string;
    timeoutMs: number;
    memoryLimitMb: number;
  }): Promise<ContainerExecutionResult> {
    const containerName = `funcode-exec-${randomUUID().slice(0, 12)}`;
    const args = buildDockerRunArgs({
      containerName,
      image: params.image,
      workDir: params.workDir,
      mountMode: params.mountMode,
      memoryLimitMb: params.memoryLimitMb,
      command: params.command,
      extraMounts: params.extraMounts,
    });

    const startedAt = performance.now();
    const state = {
      timedOut: false,
      outputLimitExceeded: false,
      spawnFailed: false,
      removalStarted: false,
      totalOutputBytes: 0,
    };
    let exitCode: number | null = null;
    let removalPromise: Promise<ContainerCleanupResult> | null = null;

    const eventWatcher = this.startContainerEventWatcher(containerName);
    const child = this.spawnDocker(args, ['pipe', 'pipe', 'pipe']);

    const ensureContainerRemoved = (): Promise<ContainerCleanupResult> => {
      if (!removalPromise) {
        state.removalStarted = true;
        removalPromise = this.removeContainer(containerName);
      }
      return removalPromise;
    };

    const forceTerminateContainer = (): void => {
      void ensureContainerRemoved();
      if (!child.killed) {
        child.kill('SIGKILL');
      }
    };

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const appendBoundedCombined = (chunks: Buffer[], chunk: Buffer): void => {
      if (state.outputLimitExceeded) {
        return;
      }

      const remaining = this.maxOutputBytes - state.totalOutputBytes;
      if (chunk.byteLength > remaining) {
        if (remaining > 0) {
          chunks.push(chunk.subarray(0, remaining));
          state.totalOutputBytes += remaining;
        }
        state.outputLimitExceeded = true;
        forceTerminateContainer();
        return;
      }

      chunks.push(chunk);
      state.totalOutputBytes += chunk.byteLength;
    };

    const timer = setTimeout(() => {
      state.timedOut = true;
      forceTerminateContainer();
    }, params.timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      appendBoundedCombined(stdoutChunks, chunk);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      appendBoundedCombined(stderrChunks, chunk);
    });

    if (child.stdin) {
      child.stdin.on('error', () => undefined);
      if (params.stdin.length > 0) {
        child.stdin.write(params.stdin);
      }
      child.stdin.end();
    }

    let oomStatus: OomCheckStatus = 'unknown';
    let cleanupResult: ContainerCleanupResult | undefined;

    try {
      exitCode = await new Promise<number | null>((resolve, reject) => {
        child.on('error', (err) => {
          state.spawnFailed = true;
          reject(err);
        });
        child.on('close', (code) => {
          resolve(code);
        });
      });

      if (!state.timedOut && !state.outputLimitExceeded) {
        oomStatus = await eventWatcher.getOomStatus();
      } else {
        oomStatus = 'not_checked';
      }
    } finally {
      clearTimeout(timer);
      if (
        state.timedOut ||
        state.outputLimitExceeded ||
        state.spawnFailed ||
        state.removalStarted ||
        !eventWatcher.wasDestroyed()
      ) {
        cleanupResult = await ensureContainerRemoved();
      }
      eventWatcher.stop();
    }

    const runtimeMs = Math.max(1, Math.round(performance.now() - startedAt));
    const rawStdout = stripAnsiSequences(
      Buffer.concat(stdoutChunks).toString('utf8'),
    );
    const rawStderr = stripAnsiSequences(
      Buffer.concat(stderrChunks).toString('utf8'),
    );

    const oomKilled =
      !state.timedOut &&
      !state.outputLimitExceeded &&
      oomStatus === 'confirmed_oom';

    let verdict: Verdict;
    if (state.timedOut) {
      verdict = Verdict.TLE;
    } else if (state.outputLimitExceeded) {
      verdict = Verdict.OUTPUT_LIMIT;
    } else if (oomKilled) {
      verdict = Verdict.MLE;
    } else if (exitCode !== 0 && oomStatus !== 'confirmed_not_oom') {
      // Never misclassify an unconfirmed non-zero exit (when Docker event watcher failed/incomplete) as RUNTIME_ERROR
      verdict = Verdict.SYSTEM_ERROR;
    } else if (exitCode !== 0) {
      verdict = Verdict.RUNTIME_ERROR;
    } else {
      verdict = Verdict.ACCEPTED;
    }

    return {
      exitCode,
      stdout: sanitizeOutputForStorage(rawStdout, this.maxOutputBytes),
      stderr: sanitizeOutputForStorage(rawStderr, this.maxOutputBytes),
      rawStdout,
      rawStderr,
      timedOut: state.timedOut,
      oomKilled,
      oomStatus,
      outputLimitExceeded: state.outputLimitExceeded,
      runtimeMs,
      memoryKb: oomKilled ? params.memoryLimitMb * 1024 : 0,
      verdict,
      cleanupResult,
    };
  }
}
