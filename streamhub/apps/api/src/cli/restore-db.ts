/**
 * Database restore (ADR-057).
 *
 *   node apps/api/dist/cli/restore-db.js                       lists the backups
 *   node apps/api/dist/cli/restore-db.js <backup> <database>   loads one into <database>
 *
 * <database> is a database name on the cluster in MONGO_URL. Every collection
 * the backup writes must be empty there, so nothing live is ever overwritten.
 * The usual drill: restore into a new database (for example
 * streamhub_restore_check), compare, then drop it. To recover for real,
 * restore into a new database and point MONGO_URL at it, then run db:migrate
 * to rebuild the indexes.
 */
import mongoose from 'mongoose';
import { loadConfig } from '../config/env.ts';
import '../database/mongoose-settings.ts';
import { createS3Client } from '../infrastructure/storage.ts';
import { listBackups, restoreDatabase } from '../modules/backup/database-backup.ts';

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.S3_BUCKET_BACKUPS) throw new Error('S3_BUCKET_BACKUPS is not set');
  const target = { s3: createS3Client(config), bucket: config.S3_BUCKET_BACKUPS };
  const [stamp, database] = process.argv.slice(2);

  if (!stamp) {
    const backups = await listBackups(target);
    console.log(backups.length ? backups.join('\n') : 'no backups yet');
    return;
  }
  if (!database || !/^[A-Za-z0-9_-]{1,38}$/.test(database)) {
    throw new Error('usage: restore-db <backup> <database> (letters, digits, _ and -)');
  }
  await mongoose.connect(config.MONGO_URL, {
    serverSelectionTimeoutMS: config.MONGO_SERVER_SELECTION_TIMEOUT_MS,
    autoIndex: false,
  });
  try {
    const restored = await restoreDatabase(mongoose.connection.useDb(database).db!, target, stamp);
    for (const { collection, documents } of restored) console.log(`${collection}: ${documents}`);
    console.log(`restored ${stamp} into ${database}`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(`db:restore failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
