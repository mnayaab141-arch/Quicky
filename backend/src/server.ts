import { createServer } from 'node:http';
import { app } from './app.js';
import { connectDatabase, disconnectDatabase, isDatabaseConnected } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { Order } from './modules/orders/order.model.js';
import { Product } from './modules/catalog/product.model.js';
import { releaseExpiredReservations } from './modules/orders/reservation.worker.js';
import { processOrderNotificationQueue } from './modules/notifications/notification.worker.js';
import { processSlaAndAutoDispatch } from './modules/orders/autoDispatch.worker.js';
import { firebaseMessaging, isFirebaseAdminConfigured } from './modules/notifications/firebaseAdmin.js';

const server = createServer(app);
let workerTimer: NodeJS.Timeout | undefined;
let dbRetryTimer: NodeJS.Timeout | undefined;
let listenRetryTimer: NodeJS.Timeout | undefined;
let listenAttempts = 0;
const MAX_LISTEN_RETRIES = 12;
let shuttingDown = false;
let startupMaintenanceDone = false;
let workerRunning = false;

async function runStartupMaintenanceOnce(): Promise<void> {
  if (startupMaintenanceDone || !isDatabaseConnected()) return;
  startupMaintenanceDone = true;

  await Order.updateMany(
    { paymentMethod: { $in: ['upi', 'card', 'netbanking'] }, paymentStatus: 'pending_verification' },
    { $set: { paymentStatus: 'confirmed' } },
  ).catch((err: unknown) => {
    logger.warn('Prepaid order payment status auto-heal skipped', { error: String(err) });
  });

  // Auto-heal City Admin-approved products that were saved with a non-active status or pending food compliance
  await Promise.all([
    Product.updateMany(
      { approvalStatus: 'approved', isActive: true, isArchived: false, status: { $in: ['draft', 'inactive', 'archived'] } },
      { $set: { status: 'active' } },
    ),
    Product.updateMany(
      { approvalStatus: 'approved', isActive: true, isArchived: false, isFoodProduct: true, foodComplianceStatus: { $ne: 'verified' } },
      { $set: { foodComplianceStatus: 'verified' } },
    ),
  ]).catch((err: unknown) => {
    logger.warn('Approved product status auto-heal skipped', { error: String(err) });
  });

  await runBackgroundWorkers();
}

async function runBackgroundWorkers(): Promise<void> {
  if (shuttingDown || workerRunning || !isDatabaseConnected()) return;
  workerRunning = true;
  try {
    await releaseExpiredReservations().catch((error: unknown) => {
      logger.error('Reservation cleanup failed', {
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    });
    await processOrderNotificationQueue().catch((error: unknown) => {
      logger.error('Order notification processing failed', {
        name: error instanceof Error ? error.name : 'Unknown error',
      });
    });
    await processSlaAndAutoDispatch().catch((error: unknown) => {
      logger.error('AutoDispatch and SLA worker cycle failed', {
        name: error instanceof Error ? error.name : 'Unknown error',
      });
    });
  } finally {
    workerRunning = false;
  }
}

function scheduleDatabaseConnect(attempt = 1): void {
  if (shuttingDown) return;
  void connectDatabase()
    .then(() => runStartupMaintenanceOnce())
    .catch((error: unknown) => {
      const delayMs = Math.min(15_000, attempt * 3_000);
      logger.error('MongoDB connection attempt failed; retrying automatically', {
        attempt,
        retryInMs: delayMs,
        message: error instanceof Error ? error.message : String(error),
      });
      if (!shuttingDown) {
        dbRetryTimer = setTimeout(() => scheduleDatabaseConnect(attempt + 1), delayMs);
      }
    });
}

function start(): void {
  if (isFirebaseAdminConfigured()) {
    try {
      firebaseMessaging();
    } catch (error: unknown) {
      logger.warn('Firebase Admin initialization skipped', {
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const listenOnPort = (): void => {
    if (shuttingDown) return;
    server.listen(env.PORT, '0.0.0.0', () => {
      listenAttempts = 0;
      logger.info('Quicky API listening', { port: env.PORT });
    });
  };

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      listenAttempts += 1;
      if (listenAttempts <= MAX_LISTEN_RETRIES && !shuttingDown) {
        logger.warn(
          `Port ${env.PORT} is still releasing from previous instance — retrying (${listenAttempts}/${MAX_LISTEN_RETRIES})...`,
          { port: env.PORT },
        );
        listenRetryTimer = setTimeout(() => {
          server.close();
          listenOnPort();
        }, 600);
        return;
      }
      logger.error(`Port ${env.PORT} is already in use by another process.`, { port: env.PORT });
      process.exit(1);
    }
    logger.error('HTTP server error', {
      code: error.code,
      message: error.message,
    });
  });

  // Bind HTTP port immediately so /health is always reachable even while MongoDB connects/reconnects
  listenOnPort();

  scheduleDatabaseConnect(1);

  workerTimer = setInterval(() => {
    if (!isDatabaseConnected()) {
      scheduleDatabaseConnect(1);
      return;
    }
    void runBackgroundWorkers();
  }, 15_000);
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutdown requested', { signal });
  if (workerTimer) clearInterval(workerTimer);
  if (dbRetryTimer) clearTimeout(dbRetryTimer);
  if (listenRetryTimer) clearTimeout(listenRetryTimer);

  // Force-exit safety net so tsx watch reloads never leave zombie processes holding port 4000
  const forceExitTimer = setTimeout(() => {
    process.exit(0);
  }, 2_000);
  forceExitTimer.unref();

  try {
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
  } catch {
    // Ignore if server was not listening yet
  }

  server.close(async (error) => {
    if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
      logger.error('HTTP server failed to close cleanly', { name: error.name });
      process.exitCode = 1;
    }
    try {
      await disconnectDatabase();
    } finally {
      clearTimeout(forceExitTimer);
      process.exit(process.exitCode ?? 0);
    }
  });
}

// Keep the API process alive through unexpected async errors rather than crashing silently
process.on('unhandledRejection', (reason: unknown) => {
  logger.error('Unhandled promise rejection caught by server guard', {
    message: reason instanceof Error ? reason.message : String(reason),
  });
});

process.on('uncaughtException', (error: Error) => {
  logger.error('Uncaught exception caught by server guard', {
    name: error.name,
    message: error.message,
  });
});

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

start();
