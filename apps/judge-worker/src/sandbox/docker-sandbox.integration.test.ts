import { CheckerType, type RuntimeExecutionSpec, Verdict } from '@fun-code/contracts';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { access, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateTestcaseOutput } from '../checkers/testcase-checkers.js';
import {
  buildDockerRunArgs,
  type ContainerCleanupResult,
  DockerSandboxRunner,
  MANDATORY_DOCKER_SECURITY_FLAGS,
  WORKSPACE_DIR_READONLY_MODE,
  WORKSPACE_FILE_READONLY_MODE,
} from './docker-runner.js';

function isDockerPythonAvailable(): boolean {
  const probe = spawnSync('docker', ['image', 'inspect', 'python:3.12-alpine'], {
    stdio: 'ignore',
  });
  return probe.status === 0;
}

const HAS_DOCKER_PYTHON = isDockerPythonAvailable();

const PYTHON_RUNTIME: RuntimeExecutionSpec = {
  dockerImage: 'python:3.12-alpine',
  compileCmd: null,
  runCmd: 'python3 main.py',
  cpuLimit: 0.5,
  memoryMb: 128,
  timeoutMs: 4000,
};

const PYTHON_COMPILED_RUNTIME: RuntimeExecutionSpec = {
  dockerImage: 'python:3.12-alpine',
  compileCmd: 'python3 -m py_compile main.py',
  runCmd: 'python3 main.py',
  cpuLimit: 0.5,
  memoryMb: 128,
  timeoutMs: 4000,
};

class TestableDockerSandboxRunner extends DockerSandboxRunner {
  async callRemoveContainer(
    containerName: string,
  ): Promise<ContainerCleanupResult> {
    return this.removeContainer(containerName);
  }

  async callRemoveBuildVolume(
    volumeName: string,
  ): Promise<ContainerCleanupResult> {
    return this.removeBuildVolume(volumeName);
  }

  callStartEventWatcher(containerName: string) {
    return this.startContainerEventWatcher(containerName);
  }
}

describe('DockerSandboxRunner security, permissions & cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('includes all mandatory hardened Docker security flags including --rm', () => {
    const args = buildDockerRunArgs({
      containerName: 'test-c1',
      image: 'python:3.12-alpine',
      workDir: '/tmp/work',
      mountMode: 'ro',
      memoryLimitMb: 128,
      command: 'python3 main.py',
    });

    for (const flag of MANDATORY_DOCKER_SECURITY_FLAGS) {
      expect(args).toContain(flag);
    }
    expect(args).toContain('--rm');
    expect(args).toContain('--memory=128m');
    expect(args).toContain('--memory-swap=128m');
    expect(args).toContain('/tmp/work:/workspace:ro');
    expect(args.join(' ')).not.toContain('docker.sock');
  });

  it('applies least-permissive workspace permissions and cleans up on Docker spawn failure', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const badDockerRunner = new DockerSandboxRunner('nonexistent-docker-binary-xyz');
    const ws = await badDockerRunner.createIsolatedWorkspace(
      'sub-perm',
      'python-3.12',
      'print(1)\n',
    );

    try {
      if (process.platform !== 'win32') {
        const dirStat = await stat(ws.workDir);
        const fileStat = await stat(path.join(ws.workDir, ws.sourceFileName));
        expect(dirStat.mode & 0o777).toBe(WORKSPACE_DIR_READONLY_MODE);
        expect(fileStat.mode & 0o777).toBe(WORKSPACE_FILE_READONLY_MODE);
      }

      await expect(
        badDockerRunner.execute(ws.workDir, PYTHON_RUNTIME, '', 1000, 128),
      ).rejects.toThrow();

      await expect(
        badDockerRunner.compile(
          ws.workDir,
          PYTHON_COMPILED_RUNTIME,
          1000,
          128,
        ),
      ).rejects.toThrow();

      if (process.platform !== 'win32') {
        const dirStatAfter = await stat(ws.workDir);
        expect(dirStatAfter.mode & 0o777).toBe(WORKSPACE_DIR_READONLY_MODE);
      }

      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to remove container'),
      );
    } finally {
      await ws.cleanup();
    }

    await expect(access(ws.workDir)).rejects.toThrow();
  });

  it('distinguishes already-removed containers from genuine Docker cleanup failures', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const badRunner = new TestableDockerSandboxRunner(
      'nonexistent-docker-binary-xyz',
    );
    const spawnFailResult = await badRunner.callRemoveContainer('c-missing-cli');
    expect(spawnFailResult.removed).toBe(false);
    expect(spawnFailResult.alreadyRemoved).toBe(false);
    expect(spawnFailResult.error).toBeTruthy();
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('c-missing-cli'),
    );

    errSpy.mockClear();
    const mockedRunner = new TestableDockerSandboxRunner('docker');

    const makeFakeRemover = (exitCode: number, stderrText: string) => {
      const proc = new EventEmitter();
      const stderrEmitter = new EventEmitter();
      (proc as unknown as { stderr: EventEmitter }).stderr = stderrEmitter;
      queueMicrotask(() => {
        if (stderrText) {
          stderrEmitter.emit('data', Buffer.from(stderrText, 'utf8'));
        }
        proc.emit('close', exitCode);
      });
      return proc as unknown as ReturnType<
        TestableDockerSandboxRunner['spawnDocker']
      >;
    };

    const spawnSpy = vi
      .spyOn(
        mockedRunner as unknown as {
          spawnDocker: TestableDockerSandboxRunner['spawnDocker'];
        },
        'spawnDocker',
      )
      .mockImplementationOnce(() =>
        makeFakeRemover(
          1,
          'Error response from daemon: permission denied removing container',
        ),
      )
      .mockImplementationOnce(() =>
        makeFakeRemover(1, 'Error response from daemon: No such container: c-gone'),
      );

    const daemonFail = await mockedRunner.callRemoveContainer('c-daemon-err');
    expect(daemonFail.removed).toBe(false);
    expect(daemonFail.alreadyRemoved).toBe(false);
    expect(daemonFail.error).toContain('permission denied');
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('c-daemon-err'),
    );

    errSpy.mockClear();
    const alreadyGone = await mockedRunner.callRemoveContainer('c-gone');
    expect(alreadyGone).toEqual({ removed: true, alreadyRemoved: true });
    expect(errSpy).not.toHaveBeenCalled();
    expect(spawnSpy).toHaveBeenCalledTimes(2);
  });

  it('interprets Docker oom, die, and destroy events accurately across normal, delayed, incomplete, and failed watcher cases', async () => {
    const runnerWithMockedEvents = new TestableDockerSandboxRunner('docker');

    const makeEventProc = (
      driver: (controls: {
        emitAction: (action: string) => void;
        close: (code: number) => void;
        errorStream: (err: Error) => void;
      }) => void,
    ) => {
      const proc = new EventEmitter();
      const stdout = new EventEmitter() as EventEmitter & {
        destroy: ReturnType<typeof vi.fn>;
      };
      stdout.destroy = vi.fn();
      const stderr = new EventEmitter() as EventEmitter & {
        destroy: ReturnType<typeof vi.fn>;
      };
      stderr.destroy = vi.fn();
      Object.assign(proc, {
        stdout,
        stderr,
        exitCode: null,
        signalCode: null,
        killed: false,
        kill: vi.fn(),
      });

      driver({
        emitAction: (action: string) => {
          stdout.emit('data', Buffer.from(`${action}\n`, 'utf8'));
        },
        close: (code: number) => {
          proc.emit('close', code);
        },
        errorStream: (err: Error) => {
          stdout.emit('error', err);
        },
      });

      return proc as unknown as ReturnType<
        TestableDockerSandboxRunner['spawnDocker']
      >;
    };

    const spawnSpy = vi.spyOn(
      runnerWithMockedEvents as unknown as {
        spawnDocker: TestableDockerSandboxRunner['spawnDocker'];
      },
      'spawnDocker',
    );

    // 1. Watcher unexpected exit & stream error -> unknown
    spawnSpy
      .mockImplementationOnce(() =>
        makeEventProc(({ close }) => {
          queueMicrotask(() => {
            close(1);
          });
        }),
      )
      .mockImplementationOnce(() =>
        makeEventProc(({ errorStream }) => {
          queueMicrotask(() => {
            errorStream(new Error('stream read aborted'));
          });
        }),
      );

    const wClose = runnerWithMockedEvents.callStartEventWatcher('c-ev-close');
    await expect(wClose.getOomStatus()).resolves.toBe('unknown');
    wClose.stop();

    const wErr = runnerWithMockedEvents.callStartEventWatcher('c-ev-err');
    await expect(wErr.getOomStatus()).resolves.toBe('unknown');
    wErr.stop();

    // 2. Normal container termination (die -> destroy, no oom) -> confirmed_not_oom
    spawnSpy.mockImplementationOnce(() =>
      makeEventProc(({ emitAction }) => {
        queueMicrotask(() => {
          emitAction('start');
          emitAction('die');
          emitAction('destroy');
        });
      }),
    );
    const wNormal = runnerWithMockedEvents.callStartEventWatcher('c-ev-normal');
    await expect(wNormal.getOomStatus()).resolves.toBe('confirmed_not_oom');
    wNormal.stop();

    // 3. Delayed events: die arrives first, then delayed destroy arrives -> confirmed_not_oom
    spawnSpy.mockImplementationOnce(() =>
      makeEventProc(({ emitAction }) => {
        setTimeout(() => {
          emitAction('die');
        }, 15);
        setTimeout(() => {
          emitAction('destroy');
        }, 45);
      }),
    );
    const wDelayedNormal =
      runnerWithMockedEvents.callStartEventWatcher('c-ev-delay-ok');
    await expect(wDelayedNormal.getOomStatus()).resolves.toBe(
      'confirmed_not_oom',
    );
    wDelayedNormal.stop();

    // 4. Delayed OOM arriving after die but before destroy -> confirmed_oom
    spawnSpy.mockImplementationOnce(() =>
      makeEventProc(({ emitAction }) => {
        setTimeout(() => {
          emitAction('die');
        }, 15);
        setTimeout(() => {
          emitAction('oom');
        }, 40);
        setTimeout(() => {
          emitAction('destroy');
        }, 65);
      }),
    );
    const wDelayedOom =
      runnerWithMockedEvents.callStartEventWatcher('c-ev-delay-oom');
    await expect(wDelayedOom.getOomStatus()).resolves.toBe('confirmed_oom');
    wDelayedOom.stop();

    // 5. Incomplete monitoring (destroy without die, or die without destroy) -> unknown
    vi.useFakeTimers();
    try {
      spawnSpy
        .mockImplementationOnce(() =>
          makeEventProc(({ emitAction }) => {
            queueMicrotask(() => {
              emitAction('destroy');
            });
          }),
        )
        .mockImplementationOnce(() =>
          makeEventProc(({ emitAction }) => {
            queueMicrotask(() => {
              emitAction('die');
            });
          }),
        );

      const wDestroyOnly =
        runnerWithMockedEvents.callStartEventWatcher('c-ev-destroy-only');
      const p1 = wDestroyOnly.getOomStatus();
      await vi.advanceTimersByTimeAsync(800);
      await expect(p1).resolves.toBe('unknown');
      wDestroyOnly.stop();

      const wDieOnly =
        runnerWithMockedEvents.callStartEventWatcher('c-ev-die-only');
      const p2 = wDieOnly.getOomStatus();
      await vi.advanceTimersByTimeAsync(800);
      await expect(p2).resolves.toBe('unknown');
      wDieOnly.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cleans up build volumes on registration, initialization, and compile execution failures without leaking', async () => {
    const runner = new TestableDockerSandboxRunner('docker');
    const ws = await runner.createIsolatedWorkspace(
      'sub-vol-safe',
      'python-3.12',
      'print(1)\n',
    );

    const removedVolumes: string[] = [];
    vi.spyOn(
      runner as unknown as {
        createBuildVolume: (name: string) => Promise<void>;
      },
      'createBuildVolume',
    ).mockResolvedValue(undefined);
    const removeVolSpy = vi
      .spyOn(
        runner as unknown as {
          removeBuildVolume: (name: string) => Promise<ContainerCleanupResult>;
        },
        'removeBuildVolume',
      )
      .mockImplementation((name: string) => {
        removedVolumes.push(name);
        return Promise.resolve({ removed: true, alreadyRemoved: false });
      });

    try {
      // Case A: registerBuildVolume throws right after createBuildVolume succeeds -> volume removed immediately
      const regSpy = vi
        .spyOn(
          runner as unknown as {
            registerBuildVolume: (workDir: string, name: string) => void;
          },
          'registerBuildVolume',
        )
        .mockImplementationOnce(() => {
          throw new Error('Registration map error');
        });
      await expect(
        runner.compile(ws.workDir, PYTHON_COMPILED_RUNTIME, 2000, 128),
      ).rejects.toThrow('Registration map error');
      expect(removeVolSpy).toHaveBeenCalledTimes(1);
      regSpy.mockRestore();

      // Case B: initializeOwnedBuildVolume fails -> registered volume removed immediately
      const initSpy = vi
        .spyOn(
          runner as unknown as {
            initializeOwnedBuildVolume: (
              name: string,
              image: string,
            ) => Promise<void>;
          },
          'initializeOwnedBuildVolume',
        )
        .mockRejectedValueOnce(new Error('chown failed'));
      await expect(
        runner.compile(ws.workDir, PYTHON_COMPILED_RUNTIME, 2000, 128),
      ).rejects.toThrow('chown failed');
      expect(removeVolSpy).toHaveBeenCalledTimes(2);

      // Case C: runContainer throws unexpected error -> volume removed immediately
      initSpy.mockResolvedValue(undefined);
      const runSpy = vi
        .spyOn(
          runner as unknown as {
            runContainer: (opts: unknown) => Promise<unknown>;
          },
          'runContainer',
        )
        .mockRejectedValueOnce(new Error('Docker CLI crashed'));
      await expect(
        runner.compile(ws.workDir, PYTHON_COMPILED_RUNTIME, 2000, 128),
      ).rejects.toThrow('Docker CLI crashed');
      expect(removeVolSpy).toHaveBeenCalledTimes(3);

      // Case D: runContainer succeeds for compile, then cleanup() removes volume in finally
      runSpy.mockResolvedValueOnce({
        exitCode: 0,
        stdout: '',
        stderr: '',
        rawStdout: '',
        rawStderr: '',
        timedOut: false,
        oomKilled: false,
        oomStatus: 'confirmed_not_oom',
        outputLimitExceeded: false,
        runtimeMs: 12,
        memoryKb: 0,
        verdict: Verdict.ACCEPTED,
      });
      const okRes = await runner.compile(
        ws.workDir,
        PYTHON_COMPILED_RUNTIME,
        2000,
        128,
      );
      expect(okRes.verdict).toBe(Verdict.ACCEPTED);
      // Not removed yet because execute() needs the compiled volume
      expect(removeVolSpy).toHaveBeenCalledTimes(3);
    } finally {
      await ws.cleanup();
    }

    expect(removeVolSpy).toHaveBeenCalledTimes(4);
    expect(new Set(removedVolumes).size).toBe(4);
  });

  it('retries transient volume-in-use errors up to 5 attempts, skips retry on unrelated errors, and preserves cleanup mapping on failure', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const runner = new TestableDockerSandboxRunner('docker');

    const makeFakeVolRemover = (exitCode: number, stderrText: string) => {
      const proc = new EventEmitter();
      const stderrEmitter = new EventEmitter();
      (proc as unknown as { stderr: EventEmitter }).stderr = stderrEmitter;
      queueMicrotask(() => {
        if (stderrText) {
          stderrEmitter.emit('data', Buffer.from(stderrText, 'utf8'));
        }
        proc.emit('close', exitCode);
      });
      return proc as unknown as ReturnType<
        TestableDockerSandboxRunner['spawnDocker']
      >;
    };

    const spawnSpy = vi.spyOn(
      runner as unknown as {
        spawnDocker: TestableDockerSandboxRunner['spawnDocker'];
      },
      'spawnDocker',
    );

    // 1. Transient "volume is in use" twice, then succeeds on 3rd attempt
    spawnSpy
      .mockImplementationOnce(() =>
        makeFakeVolRemover(
          1,
          'Error response from daemon: remove vol-1: volume is in use - [c1]',
        ),
      )
      .mockImplementationOnce(() =>
        makeFakeVolRemover(
          1,
          'Error response from daemon: remove vol-1: volume is in use - [c1]',
        ),
      )
      .mockImplementationOnce(() => makeFakeVolRemover(0, ''));

    const transientRes = await runner.callRemoveBuildVolume('vol-1');
    expect(transientRes).toEqual({ removed: true, alreadyRemoved: false });
    expect(spawnSpy).toHaveBeenCalledTimes(3);
    expect(errSpy).not.toHaveBeenCalled();

    // 2. Unrelated error is NOT retried (1 attempt only) and logs failure
    spawnSpy.mockClear();
    spawnSpy.mockImplementationOnce(() =>
      makeFakeVolRemover(1, 'Error response from daemon: permission denied'),
    );
    const unrelatedRes = await runner.callRemoveBuildVolume('vol-perm');
    expect(unrelatedRes.removed).toBe(false);
    expect(unrelatedRes.alreadyRemoved).toBe(false);
    expect(unrelatedRes.error).toContain('permission denied');
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('vol-perm'));

    // 3. Exhausted retries (5 attempts total) then ws.cleanup() retries successfully, and repeated cleanup is idempotent
    errSpy.mockClear();
    spawnSpy.mockClear();
    for (let i = 0; i < 5; i += 1) {
      spawnSpy.mockImplementationOnce(() =>
        makeFakeVolRemover(
          1,
          'Error response from daemon: remove vol-exhaust: volume is in use - [c2]',
        ),
      );
    }
    const exhaustedRes = await runner.callRemoveBuildVolume('vol-exhaust');
    expect(exhaustedRes.removed).toBe(false);
    expect(exhaustedRes.error).toContain('volume is in use');
    expect(spawnSpy).toHaveBeenCalledTimes(5);
    expect(errSpy).toHaveBeenCalledTimes(1);

    // 4. Already-removed volume returns { removed: true, alreadyRemoved: true } without logging error
    errSpy.mockClear();
    spawnSpy.mockClear();
    spawnSpy.mockImplementationOnce(() =>
      makeFakeVolRemover(1, 'Error response from daemon: No such volume: vol-gone'),
    );
    const alreadyGoneRes = await runner.callRemoveBuildVolume('vol-gone');
    expect(alreadyGoneRes).toEqual({ removed: true, alreadyRemoved: true });
    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).not.toHaveBeenCalled();

    // 5. Failed compile cleanup retains mapping so ws.cleanup() retries, and dir removal error is not masked
    const runner2 = new TestableDockerSandboxRunner('docker');
    const ws = await runner2.createIsolatedWorkspace(
      'sub-retry-cleanup',
      'python-3.12',
      'def broken(:\n',
    );
    vi.spyOn(
      runner2 as unknown as {
        createBuildVolume: (name: string) => Promise<void>;
      },
      'createBuildVolume',
    ).mockResolvedValue(undefined);
    vi.spyOn(
      runner2 as unknown as {
        initializeOwnedBuildVolume: (name: string, img: string) => Promise<void>;
      },
      'initializeOwnedBuildVolume',
    ).mockResolvedValue(undefined);
    vi.spyOn(
      runner2 as unknown as {
        runContainer: (opts: unknown) => Promise<unknown>;
      },
      'runContainer',
    ).mockResolvedValue({
      exitCode: 1,
      stdout: '',
      stderr: 'SyntaxError',
      rawStdout: '',
      rawStderr: 'SyntaxError',
      timedOut: false,
      oomKilled: false,
      oomStatus: 'confirmed_not_oom',
      outputLimitExceeded: false,
      runtimeMs: 10,
      memoryKb: 0,
      verdict: Verdict.RUNTIME_ERROR,
    });

    const removeVolSpy = vi
      .spyOn(
        runner2 as unknown as {
          removeBuildVolume: (name: string) => Promise<ContainerCleanupResult>;
        },
        'removeBuildVolume',
      )
      // 1st call (in compile): fails -> mapping preserved
      .mockResolvedValueOnce({
        removed: false,
        alreadyRemoved: false,
        error: 'volume is in use',
      })
      // 2nd call (in ws.cleanup while dir rm fails): throws -> must NOT mask dir error!
      .mockRejectedValueOnce(new Error('Volume cleanup secondary error'))
      // 3rd call (idempotent retry ws.cleanup): succeeds!
      .mockResolvedValueOnce({ removed: true, alreadyRemoved: false });

    const compileErrRes = await runner2.compile(
      ws.workDir,
      PYTHON_COMPILED_RUNTIME,
      2000,
      128,
    );
    expect(compileErrRes.verdict).toBe(Verdict.COMPILE_ERROR);
    expect(removeVolSpy).toHaveBeenCalledTimes(1);

    const rmDirSpy = vi
      .spyOn(
        runner2 as unknown as {
          removeWorkspaceDir: (dir: string) => Promise<void>;
        },
        'removeWorkspaceDir',
      )
      .mockRejectedValueOnce(new Error('EBUSY: workspace dir locked'));

    // ws.cleanup() must surface original dir error rather than masking it with volume error
    await expect(ws.cleanup()).rejects.toThrow('EBUSY: workspace dir locked');
    expect(removeVolSpy).toHaveBeenCalledTimes(2);

    // Retry ws.cleanup() succeeds and clears mapping; subsequent call is an idempotent no-op
    rmDirSpy.mockRestore();
    await expect(ws.cleanup()).resolves.toBeUndefined();
    expect(removeVolSpy).toHaveBeenCalledTimes(3);

    await expect(ws.cleanup()).resolves.toBeUndefined();
    expect(removeVolSpy).toHaveBeenCalledTimes(3);
  });
});

describe.skipIf(!HAS_DOCKER_PYTHON)(
  'DockerSandboxRunner real Docker Engine integration tests',
  () => {
    const runner = new DockerSandboxRunner('docker');

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('verifies UID 65534 and read-only workspace permissions from inside the container', async () => {
      const inspectScript = [
        'import os, stat',
        'uid = os.geteuid()',
        'gid = os.getegid()',
        'mode = stat.S_IMODE(os.stat("/workspace/main.py").st_mode)',
        'no_write_bits = (mode & 0o222) == 0',
        'write_blocked = False',
        'try:',
        '    with open("/workspace/evil.txt", "w") as f:',
        '        f.write("x")',
        'except OSError:',
        '    write_blocked = True',
        'print(f"{uid}:{gid}:{no_write_bits}:{write_blocked}")',
      ].join('\n');

      const ws = await runner.createIsolatedWorkspace(
        'sub-inside-perms',
        'python-3.12',
        inspectScript,
      );
      try {
        const res = await runner.execute(
          ws.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          128,
        );
        expect(res.verdict).toBe(Verdict.ACCEPTED);
        expect(res.rawStdout.trim()).toBe('65534:65534:True:True');
      } finally {
        await ws.cleanup();
      }
    }, 20_000);

    it('creates build volume owned by 65534:65534 (0o700), keeps /workspace-src:ro, and enforces :ro runtime', async () => {
      const runtimeCheckScript = [
        'import os, stat',
        'st = os.stat("/workspace")',
        'runtime_write_blocked = False',
        'try:',
        '    with open("/workspace/pwned.txt", "w") as f:',
        '        f.write("x")',
        'except OSError:',
        '    runtime_write_blocked = True',
        'print(f"{st.st_uid}:{st.st_gid}:{oct(stat.S_IMODE(st.st_mode))}:{runtime_write_blocked}")',
      ].join('\n');

      // Custom compileCmd inspects BOTH /workspace-src (read-only) and /workspace (build volume) during compile!
      const compiledInspectRuntime: RuntimeExecutionSpec = {
        dockerImage: 'python:3.12-alpine',
        compileCmd: [
          'src_ro=$(touch /workspace-src/inject.txt 2>/dev/null && echo False || echo True)',
          '&& python3 -c "import os, stat; st = os.stat(\'/workspace\'); print(f\'COMPILE:{st.st_uid}:{st.st_gid}:{oct(stat.S_IMODE(st.st_mode))}:$src_ro\')"',
          '&& python3 -m py_compile main.py',
        ].join(' '),
        runCmd: 'python3 main.py',
        cpuLimit: 0.5,
        memoryMb: 128,
        timeoutMs: 4000,
      };

      const ws = await runner.createIsolatedWorkspace(
        'sub-compile-owned',
        'python-3.12',
        runtimeCheckScript,
      );
      try {
        const compileRes = await runner.compile(
          ws.workDir,
          compiledInspectRuntime,
          10_000,
          128,
        );
        expect(compileRes.verdict).toBe(Verdict.ACCEPTED);
        expect(compileRes.oomStatus).toBe('confirmed_not_oom');
        expect(compileRes.rawStdout.trim()).toBe('COMPILE:65534:65534:0o700:True');

        const execRes = await runner.execute(
          ws.workDir,
          compiledInspectRuntime,
          '',
          10_000,
          128,
        );
        expect(execRes.verdict).toBe(Verdict.ACCEPTED);
        expect(execRes.oomStatus).toBe('confirmed_not_oom');
        expect(execRes.rawStdout.trim()).toBe('65534:65534:0o700:True');

        const noCompileRes = await runner.compile(
          ws.workDir,
          PYTHON_RUNTIME,
          10_000,
          128,
        );
        expect(noCompileRes.verdict).toBe(Verdict.ACCEPTED);
        expect(noCompileRes.oomStatus).toBe('not_checked');
      } finally {
        await ws.cleanup();
      }
    }, 25_000);

    it('handles Docker event watcher failure by reporting unknown OOM status and SYSTEM_ERROR without misclassifying as RUNTIME_ERROR', async () => {
      const failingWatcherRunner = new TestableDockerSandboxRunner('docker');
      const stopMock = vi.fn();

      // Simulate unexpected event watcher failure (`docker events` crashed/stream closed early)
      vi.spyOn(
        failingWatcherRunner as unknown as {
          startContainerEventWatcher: TestableDockerSandboxRunner['startContainerEventWatcher'];
        },
        'startContainerEventWatcher',
      ).mockReturnValue({
        getOomStatus: () => Promise.resolve('unknown'),
        wasDestroyed: () => false,
        stop: stopMock,
      });

      const ws = await failingWatcherRunner.createIsolatedWorkspace(
        'sub-watcher-fail',
        'python-3.12',
        'import sys\nsys.exit(137)\n',
      );
      try {
        const res = await failingWatcherRunner.execute(
          ws.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          128,
        );
        expect(res.exitCode).toBe(137);
        expect(res.oomStatus).toBe('unknown');
        expect(res.oomKilled).toBe(false);
        expect(res.verdict).toBe(Verdict.SYSTEM_ERROR);
        expect(stopMock).toHaveBeenCalledTimes(1);
      } finally {
        await ws.cleanup();
      }
    }, 20_000);

    it('executes Python Two Sum cleanly and removes temp workspace', async () => {
      const twoSumSource = [
        'import sys',
        'data = sys.stdin.read().strip().split()',
        'n = int(data[0])',
        'target = int(data[1])',
        'nums = [int(x) for x in data[2:2+n]]',
        'seen = {}',
        'for i, num in enumerate(nums):',
        '    diff = target - num',
        '    if diff in seen:',
        '        print(f"{seen[diff]} {i}")',
        '        break',
        '    seen[num] = i',
      ].join('\n');

      const ws = await runner.createIsolatedWorkspace(
        'sub-twosum',
        'python-3.12',
        twoSumSource,
      );
      const workDir = ws.workDir;
      try {
        const res = await runner.execute(
          ws.workDir,
          PYTHON_RUNTIME,
          '4 9\n2 7 11 15\n',
          10_000,
          128,
        );
        expect(res.verdict).toBe(Verdict.ACCEPTED);
        expect(res.oomStatus).toBe('confirmed_not_oom');
        expect(
          evaluateTestcaseOutput(res.rawStdout, '0 1', {
            type: CheckerType.WHITESPACE,
          }).passed,
        ).toBe(true);
      } finally {
        await ws.cleanup();
      }

      await expect(access(workDir)).rejects.toThrow();
    }, 20_000);

    it('detects compilation failure in isolated compile container', async () => {
      const ws = await runner.createIsolatedWorkspace(
        'sub-compile-err',
        'python-3.12',
        'def broken(:\n    pass\n',
      );
      try {
        const compileRes = await runner.compile(
          ws.workDir,
          PYTHON_COMPILED_RUNTIME,
          10_000,
          128,
        );
        expect(compileRes.verdict).toBe(Verdict.COMPILE_ERROR);
        expect(compileRes.oomStatus).toBe('confirmed_not_oom');
        expect(compileRes.stderr).toContain('SyntaxError');
      } finally {
        await ws.cleanup();
      }
      const leftoverVolumes = spawnSync(
        'docker',
        ['volume', 'ls', '--filter', 'name=funcode-build-', '--format', '{{.Name}}'],
        { encoding: 'utf8' },
      );
      expect(leftoverVolumes.stdout.trim()).toBe('');
    }, 20_000);

    it('detects confirmed non-OOM runtime error and does not misclassify exit 137 or MemoryError text', async () => {
      const ws = await runner.createIsolatedWorkspace(
        'sub-runtime-err',
        'python-3.12',
        'print(1 / 0)\n',
      );
      try {
        const res = await runner.execute(
          ws.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          128,
        );
        expect(res.verdict).toBe(Verdict.RUNTIME_ERROR);
        expect(res.oomStatus).toBe('confirmed_not_oom');
        expect(res.oomKilled).toBe(false);
        expect(res.stderr).toContain('ZeroDivisionError');
      } finally {
        await ws.cleanup();
      }

      const wsSpoof = await runner.createIsolatedWorkspace(
        'sub-oom-spoof',
        'python-3.12',
        'import sys\nprint("MemoryError: fake", file=sys.stderr)\nsys.exit(137)\n',
      );
      try {
        const spoofRes = await runner.execute(
          wsSpoof.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          128,
        );
        expect(spoofRes.exitCode).toBe(137);
        expect(spoofRes.oomStatus).toBe('confirmed_not_oom');
        expect(spoofRes.oomKilled).toBe(false);
        expect(spoofRes.verdict).toBe(Verdict.RUNTIME_ERROR);
      } finally {
        await wsSpoof.cleanup();
      }
    }, 20_000);

    it('preserves TLE precedence over OOM/event watcher on infinite loop and cleans up temp dir', async () => {
      const ws = await runner.createIsolatedWorkspace(
        'sub-tle',
        'python-3.12',
        'while True:\n    pass\n',
      );
      try {
        const res = await runner.execute(
          ws.workDir,
          PYTHON_RUNTIME,
          '',
          1500,
          128,
        );
        expect(res.verdict).toBe(Verdict.TLE);
        expect(res.timedOut).toBe(true);
        expect(res.oomStatus).toBe('not_checked');
        expect(res.oomKilled).toBe(false);
      } finally {
        await ws.cleanup();
      }
      await expect(access(ws.workDir)).rejects.toThrow();
    }, 20_000);

    it('detects confirmed Docker oom event on --rm container as MLE', async () => {
      const ws = await runner.createIsolatedWorkspace(
        'sub-mle',
        'python-3.12',
        'buf = bytearray(64 * 1024 * 1024)\nprint(len(buf))\n',
      );
      try {
        const res = await runner.execute(
          ws.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          16,
        );
        expect(res.verdict).toBe(Verdict.MLE);
        expect(res.oomStatus).toBe('confirmed_oom');
        expect(res.oomKilled).toBe(true);
      } finally {
        await ws.cleanup();
      }
    }, 20_000);

    it('blocks outbound network access inside container (--network=none)', async () => {
      const netSource = [
        'import socket',
        'try:',
        '    socket.create_connection(("1.1.1.1", 80), timeout=1)',
        '    print("CONNECTED")',
        'except OSError as exc:',
        '    print(f"BLOCKED:{exc.errno}")',
      ].join('\n');

      const ws = await runner.createIsolatedWorkspace(
        'sub-net',
        'python-3.12',
        netSource,
      );
      try {
        const res = await runner.execute(
          ws.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          128,
        );
        expect(res.verdict).toBe(Verdict.ACCEPTED);
        expect(res.rawStdout).toContain('BLOCKED:');
        expect(res.rawStdout).not.toContain('CONNECTED');
      } finally {
        await ws.cleanup();
      }
    }, 20_000);

    it('enforces combined 64 KB stdout + stderr limit (OUTPUT_LIMIT) precedence', async () => {
      const wsSingle = await runner.createIsolatedWorkspace(
        'sub-ole-single',
        'python-3.12',
        'print("A" * 200000)\n',
      );
      try {
        const res = await runner.execute(
          wsSingle.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          128,
        );
        expect(res.verdict).toBe(Verdict.OUTPUT_LIMIT);
        expect(res.outputLimitExceeded).toBe(true);
        expect(res.oomStatus).toBe('not_checked');
        expect(res.oomKilled).toBe(false);
      } finally {
        await wsSingle.cleanup();
      }

      const wsCombined = await runner.createIsolatedWorkspace(
        'sub-ole-combined',
        'python-3.12',
        [
          'import sys',
          'sys.stdout.write("O" * 40000)',
          'sys.stdout.flush()',
          'sys.stderr.write("E" * 40000)',
          'sys.stderr.flush()',
        ].join('\n'),
      );
      try {
        const combinedRes = await runner.execute(
          wsCombined.workDir,
          PYTHON_RUNTIME,
          '',
          10_000,
          128,
        );
        expect(combinedRes.verdict).toBe(Verdict.OUTPUT_LIMIT);
        expect(combinedRes.outputLimitExceeded).toBe(true);
        expect(combinedRes.oomStatus).toBe('not_checked');
        expect(combinedRes.oomKilled).toBe(false);
        const combinedBytes =
          Buffer.byteLength(combinedRes.rawStdout, 'utf8') +
          Buffer.byteLength(combinedRes.rawStderr, 'utf8');
        expect(combinedBytes).toBeLessThanOrEqual(64 * 1024);
      } finally {
        await wsCombined.cleanup();
      }
    }, 20_000);

    it('executes SQL read-only checker in isolated SQLite container and blocks DB mutations', async () => {
      const seedSql = [
        'CREATE TABLE students (id INTEGER PRIMARY KEY, name TEXT);',
        "INSERT INTO students VALUES (1, 'Aarav'), (2, 'Diya');",
      ].join('\n');

      const selectRes = await runner.executeSqlReadOnly(
        'sub-sql-ok',
        'SELECT id, name FROM students ORDER BY id;',
        seedSql,
        'python:3.12-alpine',
        10_000,
        128,
      );
      expect(selectRes.verdict).toBe(Verdict.ACCEPTED);
      expect(
        evaluateTestcaseOutput(
          selectRes.rawStdout,
          '{"columns":["id","name"],"rows":[[1,"Aarav"],[2,"Diya"]]}',
          { type: CheckerType.SQL_READONLY },
        ).passed,
      ).toBe(true);

      const writeRes = await runner.executeSqlReadOnly(
        'sub-sql-write',
        'DELETE FROM students;',
        seedSql,
        'python:3.12-alpine',
        10_000,
        128,
      );
      expect(writeRes.verdict).toBe(Verdict.RUNTIME_ERROR);
    }, 20_000);
  },
);
