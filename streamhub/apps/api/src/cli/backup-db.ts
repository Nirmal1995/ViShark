/**
 * Database backup (ADR-057): exports every collection to the backups bucket
 * as gzipped Extended JSON (modules/backup/database-backup.ts).
 *
 *   pnpm db:backup                                      (local)
 *   node apps/api/dist/cli/backup-db.js                 (inside the API image)
 *
 * On the dev server a systemd timer runs it daily (deploy/dev/systemd/). It
 * needs S3_BUCKET_BACKUPS; on AWS the instance role can only add objects
 * under mongo/ (it cannot delete or overwrite earlier backups: the bucket is
 * versioned).
 */
import mongoose from 'mongoose';
import { loadConfig } from '../config/env.ts';
import '../database/mongoose-settings.ts';
import { createLogger } from '../infrastructure/logger.ts';
import { createS3Client } from '../infrastructure/storage.ts';
import { backupDatabase } from '../modules/backup/database-backup.ts';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ ...config, LOG_PRETTY: false });
  if (!config.S3_BUCKET_BACKUPS) throw new Error('S3_BUCKET_BACKUPS is not set');
  const started = Date.now();
  await mongoose.connect(config.MONGO_URL, {
    serverSelectionTimeoutMS: config.MONGO_SERVER_SELECTION_TIMEOUT_MS,
    autoIndex: false,
  });
  try {
    const db = mongoose.connection.db;
    if (!db) throw new Error('no database connection');
    const manifest = await backupDatabase(db, {
      s3: createS3Client(config),
      bucket: config.S3_BUCKET_BACKUPS,
    });
    logger.info(
      {
        event: 'db.backup.completed',
        backup: manifest.stamp,
        collections: manifest.collections.length,
        documents: manifest.collections.reduce((sum, c) => sum + c.documents, 0),
        bytes: manifest.collections.reduce((sum, c) => sum + c.bytes, 0),
        durationMs: Date.now() - started,
      },
      'database backup written',
    );
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(`db:backup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
