import { createJudgeWorkers } from './worker.js';

const handle = createJudgeWorkers();

for (const worker of handle.workers) {
  worker.on('ready', () => {
    console.info(`[judge-worker] Worker "${worker.name}" ready`);
  });

  worker.on('failed', (job, error) => {
    console.error(
      `[judge-worker] Worker "${worker.name}" job ${job?.id ?? 'unknown'} failed: ${error.message}`,
    );
  });
}

async function shutdown(signal: string): Promise<void> {
  console.info(`[judge-worker] Received ${signal}, shutting down...`);
  await handle.close();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
