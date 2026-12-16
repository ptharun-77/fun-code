import { createBackgroundWorker } from './worker.js';

const { worker, connection } = createBackgroundWorker();

worker.on('ready', () => {
  console.info('[background-worker] Ready and listening for background jobs');
});

worker.on('failed', (job, error) => {
  console.error(
    `[background-worker] Job ${job?.id ?? 'unknown'} failed: ${error.message}`,
  );
});

async function shutdown(signal: string): Promise<void> {
  console.info(`[background-worker] Received ${signal}, shutting down...`);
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
