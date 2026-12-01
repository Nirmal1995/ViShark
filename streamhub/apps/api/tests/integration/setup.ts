import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Router } from 'express';
import type { Redis } from 'ioredis';
import mongoose, { Types } from 'mongoose';
// Production Mongoose safety settings: tests must run with exactly these.
import '../../src/database/mongoose-settings.ts';
import request from 'supertest';
import { createApp } from '../../src/app.ts';
import { loadConfig, type AppConfig } from '../../src/config/env.ts';
import { createMemoryMailer, type Mailer } from '../../src/infrastructure/mailer.ts';
import { createRedis } from '../../src/infrastructure/redis.ts';
import type { BotCheck } from '../../src/infrastructure/turnstile.ts';
import { catalogRoutes } from '../../src/modules/catalog.ts';
import { createCourseworkService } from '../../src/modules/coursework/coursework.service.ts';
import {
  createS3Client,
  S3ObjectStorage,
  type ObjectStorage,
} from '../../src/infrastructure/storage.ts';
import { createPlaybackService } from '../../src/modules/playback/playback.service.ts';
import type { ProcessingService } from '../../src/modules/processing/processing.service.ts';
import {
  createUploadsService,
  type UploadsService,
} from '../../src/modules/uploads/uploads.service.ts';
import { createAuthModule } from '../../src/modules/auth/index.ts';
import { createPasswordHasher } from '../../src/modules/auth/password.ts';
import type { SessionPolicy } from '../../src/modules/auth/session.ts';
import { ensureIndexes } from '../../src/database/indexes.ts';
import { HealthService } from '../../src/modules/health/health.service.ts';
import { CourseModel } from '../../src/modules/courses/course.model.ts';
import { EnrolmentModel } from '../../src/modules/courses/enrolment.model.ts';
import { UserModel } from '../../src/modules/users/user.model.ts';
import { VideoModel } from '../../src/modules/videos/video.model.ts';
import { silentLogger } from '../helpers.ts';

/**
 * Integration tests run against the real local MongoDB and Redis, but in
 * separate namespaces: database "<name>_test" and Redis logical DB 15. They
 * never read or modify development data.
 */
const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

function testMongoUrl(url: string): string {
  const parsed = new URL(url);
  const db = parsed.pathname.replace(/^\//, '') || 'streamhub';
  parsed.pathname = `/${db}_test`;
  return parsed.toString();
}

function testRedisUrl(url: string): string {
  const parsed = new URL(url);
  parsed.pathname = '/15';
  return parsed.toString();
}

export const ORIGIN = 'http://localhost:5273';
export const PASSWORD = 'correct horse battery staple';

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  const base = loadConfig({
    ...process.env,
    SESSION_SECRET: 'x'.repeat(48),
    MFA_ENCRYPTION_KEY: 'k'.repeat(48),
  });
  return loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    MONGO_URL: testMongoUrl(base.MONGO_URL),
    REDIS_URL: testRedisUrl(base.REDIS_URL),
    SESSION_SECRET: 'integration-test-session-secret-0123456789abcdef',
    MFA_ENCRYPTION_KEY: 'integration-test-mfa-encryption-key-0123456789',
    WEB_ORIGIN: ORIGIN,
    CSRF_EXTRA_TRUSTED_ORIGINS: '',
    AUTH_IP_LIMIT: '1000',
    AUTH_ACCOUNT_FAILURE_LIMIT: '1000',
    // The older auth tests sign up through /auth/register; invitation tests
    // switch it off (the production default).
    AUTH_PUBLIC_REGISTRATION: 'true',
    // Most suites sign people up and sign them in; the approval flow has its own.
    AUTH_SIGNUP_APPROVAL: 'false',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

let redis: Redis | undefined;

/** Connects once per test file and empties the test namespaces. */
export async function connectTestInfra(config = testConfig()): Promise<Redis> {
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) {
    await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 3000 });
  }
  redis ??= createRedis(config.REDIS_URL, silentLogger);
  await resetTestData();
  return redis;
}

export async function resetTestData(): Promise<void> {
  // The app user has readWrite only (no dbAdmin), so it cannot drop the
  // database; emptying collections keeps their indexes, which is what we want.
  const db = mongoose.connection.db;
  if (!db) throw new Error('not connected');
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    if (!name.startsWith('system.')) await db.collection(name).deleteMany({});
  }
  await ensureIndexes();
  await redis?.flushdb();
}

export async function disconnectTestInfra(): Promise<void> {
  redis?.disconnect();
  redis = undefined;
  await mongoose.disconnect();
}

/** The media bucket (the worker's HLS output) from the test configuration. */
export function testMediaStorage(config = testConfig()): ObjectStorage {
  return new S3ObjectStorage(createS3Client(config), config.S3_BUCKET_MEDIA ?? 'streamhub-media');
}

/** The uploads bucket from the test configuration (local MinIO-compatible storage). */
export function testStorage(config = testConfig()): ObjectStorage {
  return new S3ObjectStorage(createS3Client(config), config.S3_BUCKET_UPLOADS);
}

export function buildAuthApp(options: {
  redis: Redis;
  config?: AppConfig;
  policy?: SessionPolicy;
  extraRoutes?: { path: string; router: Router }[];
  /** Defaults to an in-memory mailer whose messages are discarded. */
  mailer?: Mailer;
  /** Clock for TOTP checks. */
  now?: () => number;
  /** Defaults to the real uploads bucket from the test configuration. */
  uploads?: UploadsService;
  /** Queues processing after uploads; without it, nothing is queued. */
  processing?: ProcessingService;
  botCheck?: BotCheck;
  /** Coursework virus scan mode (ADR-058); off unless a test turns it on. */
  malwareScan?: 'off' | 'required';
}) {
  const config = options.config ?? testConfig();
  const uploads =
    options.uploads ??
    createUploadsService({
      storage: testStorage(config),
      config,
      logger: silentLogger,
      ...(options.processing ? { onVerified: (video) => options.processing!.enqueue(video) } : {}),
    });
  const auth = createAuthModule({
    config,
    logger: silentLogger,
    redis: options.redis,
    mailer: options.mailer ?? createMemoryMailer().mailer,
    mongoClientPromise: Promise.resolve(mongoose.connection.getClient()),
    ...(options.policy ? { policy: options.policy } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.botCheck ? { botCheck: options.botCheck } : {}),
  });
  const playback = createPlaybackService({
    storage: testStorage(config),
    media: testMediaStorage(config),
    config,
  });
  auth.routes.push(
    ...catalogRoutes({
      uploads,
      playback,
      redis: options.redis,
      coursework: createCourseworkService({
        storage: testStorage(config),
        mailer: options.mailer ?? createMemoryMailer().mailer,
        logger: silentLogger,
        settings: {
          webOrigin: config.WEB_ORIGIN,
          uploadUrlTtlSeconds: 900,
          malwareScan: options.malwareScan ?? 'off',
        },
        ...(options.now ? { now: () => new Date(options.now!()) } : {}),
      }),
    }),
    ...(options.extraRoutes ?? []),
  );
  return createApp({
    config: { ...config, API_DOCS_ENABLED: false },
    logger: silentLogger,
    health: new HealthService([], silentLogger),
    auth,
    version: 'test',
  });
}

export async function createUser(
  overrides: Partial<{
    email: string;
    role: 'STUDENT' | 'TEACHER' | 'SUPERVISOR' | 'ADMIN';
    displayName: string;
    verified: boolean;
    status: 'ACTIVE' | 'DEACTIVATED';
  }> = {},
  config = testConfig(),
) {
  const hasher = createPasswordHasher(config);
  return UserModel.create({
    email: overrides.email ?? 'user@example.com',
    passwordHash: await hasher.hash(PASSWORD),
    displayName: overrides.displayName ?? 'Test User',
    role: overrides.role ?? 'STUDENT',
    status: overrides.status ?? 'ACTIVE',
    emailVerifiedAt: overrides.verified === false ? null : new Date(),
  });
}

/** Logs in with a cookie-keeping agent and returns it with the CSRF token. */
export async function login(app: ReturnType<typeof buildAuthApp>, email = 'user@example.com') {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password: PASSWORD });
  if (res.status !== 200)
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return {
    agent,
    csrfToken: res.body.data.csrfToken as string,
    cookies: res.headers['set-cookie'] as unknown as string[],
  };
}

export function sessionIdFromCookies(cookies: string[]): string {
  const raw = cookies.find((c) => c.startsWith('streamhub.sid='));
  if (!raw) throw new Error('no session cookie');
  const value = decodeURIComponent(raw.split(';')[0]!.split('=')[1]!);
  // Signed cookie format: "s:<sessionId>.<signature>"
  return value.slice(2, value.lastIndexOf('.'));
}

/**
 * A course straight in the database (ADR-049): students only see the lessons
 * of courses they are enrolled in, so viewer tests need one. The course API
 * itself is tested in courses.test.ts.
 */
export async function createCourse(
  options: { students?: string[]; teachers?: string[]; title?: string } = {},
): Promise<Types.ObjectId> {
  const idOf = async (email: string) => {
    const user = await UserModel.findOne({ email }).select('_id').lean();
    if (!user) throw new Error(`no user ${email}`);
    return user._id;
  };
  const createdBy = new Types.ObjectId();
  const course = await CourseModel.create({
    title: options.title ?? 'Test course',
    createdBy,
    teacherIds: await Promise.all((options.teachers ?? []).map(idOf)),
  });
  for (const email of options.students ?? []) {
    await EnrolmentModel.create({
      courseId: course._id,
      userId: await idOf(email),
      enrolledBy: createdBy,
    });
  }
  return course._id;
}

/** Makes an existing video a lesson of a course. */
export async function placeInCourse(videoId: string, courseId: Types.ObjectId, position = 1) {
  await VideoModel.updateOne({ _id: videoId }, { $set: { courseId, position } });
}
