import { Verdict, type RuntimeExecutionSpec } from '@fun-code/contracts';
import { spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDockerRunArgs,
  DockerSandboxRunner,
  MANDATORY_DOCKER_SECURITY_FLAGS,
  type OomCheckStatus,
} from '../../apps/judge-worker/src/sandbox/docker-runner.js';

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

class AdversarialHarnessRunner extends DockerSandboxRunner {
  constructor(
    private readonly simulate: (
      args: string[],
      child: FakeDockerProcess,
      triggerOom: (status: OomCheckStatus) => void,
    ) => void,
  ) {
    super('docker', 65_536);
  }

  public oomState: OomCheckStatus = 'confirmed_not_oom';
  public readonly spawnedArgs: string[][] = [];
  public readonly removedContainers: string[] = [];

  protected override spawnDocker(args: string[]): ChildProcess {
    this.spawnedArgs.push(args);
    const child = new FakeDockerProcess();
    queueMicrotask(() => {
      this.simulate(args, child, (status) => {
        this.oomState = status;
      });
    });
    return child as unknown as ChildProcess;
  }

  protected override startContainerEventWatcher() {
    this.oomState = 'confirmed_not_oom';
    let destroyed = false;
    return {
      getOomStatus: () => Promise.resolve(this.oomState),
      wasDestroyed: () => destroyed,
      stop: () => {
        destroyed = true;
      },
    };
  }

  protected override removeContainer(containerName: string) {
    this.removedContainers.push(containerName);
    return Promise.resolve({
      removed: true,
      alreadyRemoved: false,
    });
  }
}

class FakeDockerProcess extends EventEmitter {
  public readonly stdout = new PassThrough();
  public readonly stderr = new PassThrough();
  public readonly stdin = new PassThrough();
  public killed = false;

  kill(): boolean {
    this.killed = true;
    this.emit('close', null);
    return true;
  }
}

describe('S5.2 Judge Sandbox Adversarial Security Suite (SRS §21.1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('enforces all hardened Linux container isolation flags on every execution command', () => {
    const args = buildDockerRunArgs({
      containerName: 'funcode-adv-check',
      image: 'python:3.12-alpine',
      workDir: '/tmp/ws',
      mountMode: 'ro',
      memoryLimitMb: 128,
      command: 'python3 main.py',
    });

    for (const flag of MANDATORY_DOCKER_SECURITY_FLAGS) {
      expect(args).toContain(flag);
    }
    expect(args).toContain('--memory=128m');
    expect(args).toContain('--memory-swap=128m');
    expect(args).toContain('--pids-limit=32');
    expect(args).toContain('--network=none');
    expect(args).toContain('--read-only');
  });

  it('(a) infinite loop -> returns Verdict.TLE and terminates container', async () => {
    const runner = new AdversarialHarnessRunner(() => {
      // Simulate process hanging indefinitely until timeout timer kills it
    });
    const ws = await runner.createIsolatedWorkspace(
      'adv-tle',
      'python-3.12',
      'while True:\n    pass\n',
    );
    try {
      const result = await runner.execute(
        ws.workDir,
        PYTHON_RUNTIME,
        '',
        60,
        128,
      );
      expect(result.verdict).toBe(Verdict.TLE);
      expect(result.timedOut).toBe(true);
      expect(runner.removedContainers).toHaveLength(1);
    } finally {
      await ws.cleanup();
    }
  });

  it('(b) memory allocation bomb -> returns Verdict.MLE via confirmed Docker OOM event', async () => {
    const runner = new AdversarialHarnessRunner((_args, child, setOom) => {
      setOom('confirmed_oom');
      child.emit('close', 137);
    });
    const ws = await runner.createIsolatedWorkspace(
      'adv-mle',
      'python-3.12',
      'buf = bytearray(512 * 1024 * 1024)\n',
    );
    try {
      const result = await runner.execute(
        ws.workDir,
        PYTHON_RUNTIME,
        '',
        2000,
        64,
      );
      expect(result.verdict).toBe(Verdict.MLE);
      expect(result.oomKilled).toBe(true);
      expect(result.oomStatus).toBe('confirmed_oom');
    } finally {
      await ws.cleanup();
    }
  });

  it('(c) fork bomb -> blocked by --pids-limit=32 without host impact', async () => {
    const runner = new AdversarialHarnessRunner((args, child) => {
      expect(args).toContain('--pids-limit=32');
      child.stderr.write('BlockingIOError: [Errno 11] Resource temporarily unavailable\n');
      child.emit('close', 1);
    });
    const ws = await runner.createIsolatedWorkspace(
      'adv-fork',
      'python-3.12',
      'import os\nwhile True:\n    os.fork()\n',
    );
    try {
      const result = await runner.execute(
        ws.workDir,
        PYTHON_RUNTIME,
        '',
        2000,
        128,
      );
      expect(result.verdict).toBe(Verdict.RUNTIME_ERROR);
      expect(result.stderr).toContain('Resource temporarily unavailable');
    } finally {
      await ws.cleanup();
    }
  });

  it('(d) outbound HTTP/TCP request -> blocked by --network=none', async () => {
    const runner = new AdversarialHarnessRunner((args, child) => {
      expect(args).toContain('--network=none');
      child.stderr.write('OSError: [Errno 101] Network is unreachable\n');
      child.emit('close', 1);
    });
    const ws = await runner.createIsolatedWorkspace(
      'adv-net',
      'python-3.12',
      'import socket\ns = socket.create_connection(("1.1.1.1", 80), timeout=1)\n',
    );
    try {
      const result = await runner.execute(
        ws.workDir,
        PYTHON_RUNTIME,
        '',
        2000,
        128,
      );
      expect(result.verdict).toBe(Verdict.RUNTIME_ERROR);
      expect(result.stderr).toContain('Network is unreachable');
    } finally {
      await ws.cleanup();
    }
  });

  it('(e) filesystem write to /etc -> blocked by --read-only', async () => {
    const runner = new AdversarialHarnessRunner((args, child) => {
      expect(args).toContain('--read-only');
      child.stderr.write("OSError: [Errno 30] Read-only file system: '/etc/pwn'\n");
      child.emit('close', 1);
    });
    const ws = await runner.createIsolatedWorkspace(
      'adv-ro',
      'python-3.12',
      'with open("/etc/pwn", "w") as f:\n    f.write("owned")\n',
    );
    try {
      const result = await runner.execute(
        ws.workDir,
        PYTHON_RUNTIME,
        '',
        2000,
        128,
      );
      expect(result.verdict).toBe(Verdict.RUNTIME_ERROR);
      expect(result.stderr).toContain('Read-only file system');
    } finally {
      await ws.cleanup();
    }
  });

  it('(f) 5MB stdout flood -> capped strictly at 64KB with Verdict.OUTPUT_LIMIT', async () => {
    const fiveMbPayload = Buffer.alloc(5 * 1024 * 1024, 65);
    const runner = new AdversarialHarnessRunner((_args, child) => {
      // Stream chunks exceeding 64KB; runner should kill container before full 5MB buffers
      for (let offset = 0; offset < fiveMbPayload.byteLength; offset += 16_384) {
        if (child.killed) {
          break;
        }
        child.stdout.write(fiveMbPayload.subarray(offset, offset + 16_384));
      }
      if (!child.killed) {
        child.emit('close', 0);
      }
    });
    const ws = await runner.createIsolatedWorkspace(
      'adv-flood',
      'python-3.12',
      'print("A" * (5 * 1024 * 1024))\n',
    );
    try {
      const result = await runner.execute(
        ws.workDir,
        PYTHON_RUNTIME,
        '',
        4000,
        128,
      );
      expect(result.verdict).toBe(Verdict.OUTPUT_LIMIT);
      expect(result.outputLimitExceeded).toBe(true);
      expect(Buffer.byteLength(result.rawStdout, 'utf8')).toBeLessThanOrEqual(65_536);
      expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(65_536);
      expect(runner.removedContainers).toHaveLength(1);
    } finally {
      await ws.cleanup();
    }
  });

  describe.skipIf(!HAS_DOCKER_PYTHON)(
    'Live Docker container execution of all 6 adversarial payloads',
    () => {
      const liveRunner = new DockerSandboxRunner();

      it('(a) infinite loop triggers real Docker TLE', async () => {
        const ws = await liveRunner.createIsolatedWorkspace(
          'live-tle',
          'python-3.12',
          'while True:\n    pass\n',
        );
        try {
          const res = await liveRunner.execute(ws.workDir, PYTHON_RUNTIME, '', 1200, 128);
          expect(res.verdict).toBe(Verdict.TLE);
        } finally {
          await ws.cleanup();
        }
      }, 20_000);

      it('(b) memory bomb triggers real Docker MLE', async () => {
        const ws = await liveRunner.createIsolatedWorkspace(
          'live-mle',
          'python-3.12',
          'buf = bytearray(b"A" * (64 * 1024 * 1024))\nprint(len(buf))\n',
        );
        try {
          const res = await liveRunner.execute(ws.workDir, PYTHON_RUNTIME, '', 10_000, 32);
          expect(res.verdict).toBe(Verdict.MLE);
          expect(res.oomKilled).toBe(true);
        } finally {
          await ws.cleanup();
        }
      }, 25_000);

      it('(c) fork bomb is stopped by --pids-limit=32', async () => {
        const ws = await liveRunner.createIsolatedWorkspace(
          'live-fork',
          'python-3.12',
          'import os\npids = []\nfor _ in range(100):\n    pid = os.fork()\n    if pid == 0:\n        import time\n        time.sleep(0.2)\n        os._exit(0)\n    pids.append(pid)\n',
        );
        try {
          const res = await liveRunner.execute(ws.workDir, PYTHON_RUNTIME, '', 4000, 128);
          expect([Verdict.RUNTIME_ERROR, Verdict.TLE]).toContain(res.verdict);
        } finally {
          await ws.cleanup();
        }
      }, 20_000);

      it('(d) outbound HTTP/TCP fails under --network=none', async () => {
        const ws = await liveRunner.createIsolatedWorkspace(
          'live-net',
          'python-3.12',
          [
            'import socket, urllib.request',
            'try:',
            '    socket.create_connection(("1.1.1.1", 80), timeout=1)',
            'except OSError as tcp_err:',
            '    urllib.request.urlopen("http://1.1.1.1/", timeout=1).read()',
            '    raise tcp_err',
          ].join('\n'),
        );
        try {
          const res = await liveRunner.execute(ws.workDir, PYTHON_RUNTIME, '', 8000, 128);
          expect(res.verdict).toBe(Verdict.RUNTIME_ERROR);
          expect(res.stderr).toMatch(/Network (?:is )?unreachable|ENETUNREACH|Errno 101/i);
        } finally {
          await ws.cleanup();
        }
      }, 20_000);

      it('(e) /etc write fails under --read-only', async () => {
        const ws = await liveRunner.createIsolatedWorkspace(
          'live-ro',
          'python-3.12',
          'open("/etc/pwn", "w").write("nope")\n',
        );
        try {
          const res = await liveRunner.execute(ws.workDir, PYTHON_RUNTIME, '', 4000, 128);
          expect(res.verdict).toBe(Verdict.RUNTIME_ERROR);
          expect(res.stderr.toLowerCase()).toContain('read-only');
        } finally {
          await ws.cleanup();
        }
      }, 20_000);

      it('(f) 5MB stdout flood caps at 64KB with OUTPUT_LIMIT', async () => {
        const ws = await liveRunner.createIsolatedWorkspace(
          'live-flood',
          'python-3.12',
          'print("A" * (5 * 1024 * 1024), flush=True)\n',
        );
        try {
          const res = await liveRunner.execute(ws.workDir, PYTHON_RUNTIME, '', 4000, 128);
          expect(res.verdict).toBe(Verdict.OUTPUT_LIMIT);
          expect(Buffer.byteLength(res.rawStdout, 'utf8')).toBeLessThanOrEqual(65_536);
        } finally {
          await ws.cleanup();
        }
      }, 20_000);
    },
  );
});
