import { createGzip, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import mongoose from 'mongoose';

/**
 * Logical backups of the application database (ADR-057).
 *
 * MongoDB Atlas M0 has no snapshots, so the API image exports every
 * collection as gzipped Extended JSON lines (types such as ObjectId and Date
 * survive the round trip) to the backups bucket:
 *
 *   mongo/<stamp>/<collection>.jsonl.gz
 *   mongo/<stamp>/manifest.json      written last: its presence marks a complete backup
 *
 * Sessions are left out: they expire within days, and a copy of them would
 * be a copy of everyone's sign-ins. Indexes are not copied; `db:migrate`
 * recreates them after a restore.
 *
 * Restores only ever write into empty collections, so a restore can never
 * overwrite live data by mistake; restore into a new database to compare.
 */

type Db = mongoose.mongo.Db;

const { EJSON } = mongoose.mongo.BSON;
const PREFIX = 'mongo/';
const EXCLUDED = new Set(['sessions']);
const INSERT_BATCH = 500;

export interface BackupManifest {
  version: 1;
  stamp: string;
  database: string;
  createdAt: string;
  collections: { name: string; documents: number; bytes: number; sha256: string }[];
}

export interface BackupTarget {
  s3: S3Client;
  bucket: string;
}

/** 2026-12-01T13:00:05.123Z -> 2026-12-01T130005Z: sortable, safe in a key. */
export function backupStamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
    .replace(/^(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');
}

async function collectionNames(db: Db): Promise<string[]> {
  const infos = await db.listCollections({ type: 'collection' }, { nameOnly: true }).toArray();
  return infos
    .map((info) => info.name)
    .filter((name) => !name.startsWith('system.') && !EXCLUDED.has(name))
    .sort();
}

async function exportCollection(
  db: Db,
  name: string,
): Promise<{ body: Buffer; documents: number }> {
  const gzip = createGzip({ level: 6 });
  const chunks: Buffer[] = [];
  gzip.on('data', (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<void>((resolve, reject) => {
    gzip.on('end', resolve);
    gzip.on('error', reject);
  });
  let documents = 0;
  for await (const doc of db.collection(name).find({}, { sort: { _id: 1 } })) {
    const line = `${EJSON.stringify(doc, { relaxed: false })}\n`;
    if (!gzip.write(line)) {
      await new Promise((resolve) => gzip.once('drain', resolve));
    }
    documents += 1;
  }
  gzip.end();
  await finished;
  return { body: Buffer.concat(chunks), documents };
}

/** Exports every collection, then the manifest. Returns the manifest. */
export async function backupDatabase(
  db: Db,
  target: BackupTarget,
  now = new Date(),
): Promise<BackupManifest> {
  const stamp = backupStamp(now);
  const manifest: BackupManifest = {
    version: 1,
    stamp,
    database: db.databaseName,
    createdAt: now.toISOString(),
    collections: [],
  };
  for (const name of await collectionNames(db)) {
    const { body, documents } = await exportCollection(db, name);
    await target.s3.send(
      new PutObjectCommand({
        Bucket: target.bucket,
        Key: `${PREFIX}${stamp}/${name}.jsonl.gz`,
        Body: body,
        ContentType: 'application/gzip',
      }),
    );
    manifest.collections.push({
      name,
      documents,
      bytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
    });
  }
  await target.s3.send(
    new PutObjectCommand({
      Bucket: target.bucket,
      Key: `${PREFIX}${stamp}/manifest.json`,
      Body: JSON.stringify(manifest, null, 2),
      ContentType: 'application/json',
    }),
  );
  return manifest;
}

async function readObject(target: BackupTarget, key: string): Promise<Buffer> {
  const res = await target.s3.send(new GetObjectCommand({ Bucket: target.bucket, Key: key }));
  if (!res.Body) throw new Error(`empty object: ${key}`);
  return Buffer.from(await res.Body.transformToByteArray());
}

/** Complete backups (those with a manifest), newest first. */
export async function listBackups(target: BackupTarget): Promise<string[]> {
  const stamps: string[] = [];
  let token: string | undefined;
  do {
    const page = await target.s3.send(
      new ListObjectsV2Command({ Bucket: target.bucket, Prefix: PREFIX, ContinuationToken: token }),
    );
    for (const object of page.Contents ?? []) {
      const match = /^mongo\/([^/]+)\/manifest\.json$/.exec(object.Key ?? '');
      if (match?.[1]) stamps.push(match[1]);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return stamps.sort().reverse();
}

export async function readManifest(target: BackupTarget, stamp: string): Promise<BackupManifest> {
  if (!/^[0-9TZ-]+$/.test(stamp)) throw new Error(`not a backup name: ${stamp}`);
  const manifest = JSON.parse(
    (await readObject(target, `${PREFIX}${stamp}/manifest.json`)).toString('utf8'),
  ) as BackupManifest;
  if (manifest.version !== 1 || manifest.stamp !== stamp) {
    throw new Error(`unexpected manifest for ${stamp}`);
  }
  return manifest;
}

/**
 * Loads a backup into `db`. Every collection it writes must be empty (or
 * missing); nothing is dropped or overwritten. Checks each file's SHA-256
 * against the manifest, and the document counts after loading.
 */
export async function restoreDatabase(
  db: Db,
  target: BackupTarget,
  stamp: string,
): Promise<{ collection: string; documents: number }[]> {
  const manifest = await readManifest(target, stamp);
  for (const entry of manifest.collections) {
    const existing = await db.collection(entry.name).estimatedDocumentCount();
    if (existing > 0) {
      throw new Error(
        `${db.databaseName}.${entry.name} already has ${existing} documents; restore into an empty database`,
      );
    }
  }
  const restored: { collection: string; documents: number }[] = [];
  for (const entry of manifest.collections) {
    const body = await readObject(target, `${PREFIX}${stamp}/${entry.name}.jsonl.gz`);
    const digest = createHash('sha256').update(body).digest('hex');
    if (digest !== entry.sha256)
      throw new Error(`${entry.name}: checksum does not match the manifest`);
    const lines = gunzipSync(body).toString('utf8').split('\n').filter(Boolean);
    const collection = db.collection(entry.name);
    for (let i = 0; i < lines.length; i += INSERT_BATCH) {
      const batch = lines
        .slice(i, i + INSERT_BATCH)
        .map((line) => EJSON.parse(line, { relaxed: false }) as mongoose.mongo.Document);
      await collection.insertMany(batch, { ordered: true });
    }
    const count = await collection.countDocuments();
    if (count !== entry.documents) {
      throw new Error(
        `${entry.name}: restored ${count} documents, the backup has ${entry.documents}`,
      );
    }
    restored.push({ collection: entry.name, documents: count });
  }
  return restored;
}
