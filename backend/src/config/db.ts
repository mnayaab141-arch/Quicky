import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from '../utils/logger.js';
import { NotificationEvent } from '../modules/notifications/notificationEvent.model.js';
import { PushToken } from '../modules/notifications/pushToken.model.js';

let connectionPromise: Promise<void> | null = null;
let listenersAttached = false;

function sanitizeMongoUri(raw: string): string {
  return raw.trim().replace(/^["']+|["']+$/g, '').replace(/\s+/g, '');
}

function resolveDatabaseName(uri: string): string {
  const explicit = (process.env.MONGODB_DB_NAME || env.MONGODB_DB_NAME || '').trim();
  if (explicit) return explicit;
  try {
    const parsed = new URL(uri);
    const pathDb = parsed.pathname.replace(/^\/+/, '').trim();
    if (pathDb) return pathDb;
  } catch {
    // Fall back to default quicky database name
  }
  return 'quicky';
}

function attachConnectionListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('disconnected', () => {
    connectionPromise = null;
    logger.warn('MongoDB connection lost — will reconnect automatically.');
  });

  mongoose.connection.on('reconnected', () => {
    logger.info('MongoDB connection restored.');
  });

  mongoose.connection.on('error', (err) => {
    logger.error('MongoDB connection error', {
      name: err instanceof Error ? err.name : 'MongoError',
      message: err instanceof Error ? err.message : String(err),
    });
  });
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export async function connectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) {
    return;
  }
  attachConnectionListeners();

  if (!connectionPromise) {
    const mongoUri = sanitizeMongoUri(process.env.MONGODB_URI || env.MONGODB_URI);

    const connectWithUri = async (uri: string): Promise<void> => {
      const isServerless = Boolean(process.env.VERCEL);
      const dbName = resolveDatabaseName(uri);
      await mongoose.connect(uri, {
        dbName,
        serverSelectionTimeoutMS: isServerless ? 10_000 : 15_000,
        socketTimeoutMS: 45_000,
        heartbeatFrequencyMS: 10_000,
        maxPoolSize: isServerless ? 10 : 25,
        minPoolSize: isServerless ? 0 : 2,
        family: 4,
      });
      void Promise.all([NotificationEvent.init(), PushToken.init()]).catch((err) => {
        logger.warn('Index init warning', { error: String(err) });
      });
      logger.info(`Connected to MongoDB database: ${dbName}`);
    };

    connectionPromise = connectWithUri(mongoUri)
      .catch((err) => {
        connectionPromise = null;
        throw err;
      });
  }
  await connectionPromise;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    connectionPromise = null;
  }
}
