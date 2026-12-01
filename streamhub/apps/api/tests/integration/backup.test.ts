import { CreateBucketCommand, PutObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createS3Client } from '../../src/infrastructure/storage.ts';
import {
  backupDatabase,
  backupStamp,
  listBackups,
  restoreDatabase,
} from '../../src/modules/backup/database-backup.ts';
import {
  createUser,
  connectTestInfra,
  disconnectTestInfra,
  resetTestData,
  testConfig,
} from './setup.ts';

/**
 * Backup and restore against the real local MongoDB and S3-compatible
 * storage (ADR-057): a backup survives the loss of every document, with the
 * BSON types intact.
 */
const config = testConfig();
const target = { s3: createS3Client(config), bucket: 'streamhub-backups-test' };

function db(): mongoose.mongo.Db {
  const current = mongoose.connection.db;
  if (!current) throw new Error('not connected');
  return current;
}

async function everything(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const { name } of await db().listCollections({}, { nameOnly: true }).toArray()) {
    if (name.startsWith('system.') || name === 'sessions') continue;
    const docs = await db()
      .collection(name)
      .find({}, { sort: { _id: 1 } })
      .toArray();
    if (docs.length) out[name] = docs;
  }
  return out;
}

async function wipe(): Promise<void> {
  for (const { name } of await db().listCollections({}, { nameOnly: true }).toArray()) {
    if (!name.startsWith('system.')) await db().collection(name).deleteMany({});
  }
}

beforeAll(async () => {
  await connectTestInfra();
  try {
    await target.s3.send(new CreateBucketCommand({ Bucket: target.bucket }));
  } catch (err) {
    if (!(err instanceof S3ServiceException) || !/BucketAlready/.test(err.name)) throw err;
  }
});
beforeEach(resetTestData);
afterAll(disconnectTestInfra);

describe('database backup and restore', () => {
  it('names backups so they sort by time', () => {
    expect(backupStamp(new Date('2026-12-01T13:00:05.123Z'))).toBe('2026-12-01T130005Z');
  });

  it('brings every document back, with ObjectIds, dates and binary intact', async () => {
    await createUser({ email: 'student@example.com' });
    await createUser({ email: 'teacher@example.com', role: 'TEACHER' });
    await db()
      .collection('backup_types')
      .insertOne({
        _id: new Types.ObjectId(),
        ref: new Types.ObjectId(),
        at: new Date('2026-11-30T10:00:00Z'),
        bytes: new mongoose.mongo.Binary(Buffer.from([0, 1, 2, 255])),
        big: mongoose.mongo.Long.fromString('9007199254740993'),
        nested: { list: [1, 'two', null] },
      });
    // Sessions are never backed up.
    await db()
      .collection('sessions')
      .insertOne({ _id: 'sid' as never, session: '{}' });
    const before = await everything();

    const manifest = await backupDatabase(db(), target, new Date('2026-12-01T13:00:00Z'));
    expect(manifest.collections.map((c) => c.name)).not.toContain('sessions');
    expect(manifest.collections.find((c) => c.name === 'users')?.documents).toBe(2);
    expect(await listBackups(target)).toContain(manifest.stamp);

    await wipe();
    expect(await everything()).toEqual({});

    const restored = await restoreDatabase(db(), target, manifest.stamp);
    expect(restored.find((r) => r.collection === 'backup_types')?.documents).toBe(1);
    expect(await everything()).toEqual(before);
    expect(await db().collection('sessions').countDocuments()).toBe(0);
  });

  it('never writes into a collection that already has documents', async () => {
    await createUser({ email: 'student@example.com' });
    const manifest = await backupDatabase(db(), target, new Date('2026-12-01T14:00:00Z'));
    await expect(restoreDatabase(db(), target, manifest.stamp)).rejects.toThrow(
      /already has 1 documents/,
    );
    expect(await db().collection('users').countDocuments()).toBe(1);
  });

  it('refuses a file that does not match its checksum', async () => {
    await createUser({ email: 'student@example.com' });
    const manifest = await backupDatabase(db(), target, new Date('2026-12-01T15:00:00Z'));
    await target.s3.send(
      new PutObjectCommand({
        Bucket: target.bucket,
        Key: `mongo/${manifest.stamp}/users.jsonl.gz`,
        Body: Buffer.from('not the backup'),
      }),
    );
    await wipe();
    await expect(restoreDatabase(db(), target, manifest.stamp)).rejects.toThrow(/checksum/);
  });

  it('only lists backups that finished (have a manifest)', async () => {
    await target.s3.send(
      new PutObjectCommand({
        Bucket: target.bucket,
        Key: 'mongo/2026-12-01T160000Z/users.jsonl.gz',
        Body: Buffer.from('half a backup'),
      }),
    );
    expect(await listBackups(target)).not.toContain('2026-12-01T160000Z');
  });
});
