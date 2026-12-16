import { createJudgeWorker } from './worker.js';

const { worker, connection } = createJudgeWorker();

worker.on('ready', () => {
  console.info('[judge-worker] Ready and listening for judge jobs');
});

worker.on('failed', (job, error) => {
  console.error(
    `[judge-worker] Job ${job?.id ?? 'unknown'} failed: ${error.message}`,
  );
});

async function shutdown(signal: string): Promise<void> {
  console.info(`[judge-worker] Received ${signal}, shutting down...`);
  await worker.close();
  await connection.quit();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
