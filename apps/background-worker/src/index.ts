import { sanitizeErrorMessage } from './services/error-sanitizer.js';
import { createBackgroundWorker } from './worker.js';

const bundle = createBackgroundWorker();
const registeredWorkers = Object.entries(bundle.workers);

for (const [name, worker] of registeredWorkers) {
  worker.on('ready', () => {
    console.info(`[background-worker] Queue worker "${name}" ready`);
  });

  worker.on('failed', (job, error) => {
    console.error(
      `[background-worker] Worker "${name}" job ${job?.id ?? 'unknown'} failed: ${sanitizeErrorMessage(error)}`,
    );
  });
}

let shutdownStarted = false;

async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) {
    return;
  }
  shutdownStarted = true;
  console.info(
    `[background-worker] Received ${signal}, draining ${registeredWorkers.length} workers...`,
  );
  try {
    await bundle.close();
    process.exit(0);
  } catch (error: unknown) {
    console.error(
      `[background-worker] Shutdown error: ${sanitizeErrorMessage(error)}`,
    );
    process.exit(1);
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
