import { z } from 'zod';

/**
 * All runtime configuration comes from environment variables and is validated
 * once at startup. The process refuses to start with invalid configuration
 * (fail fast) instead of failing later on the first request that needs it.
 */

const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const port = z.coerce.number().int().min(1).max(65_535);

const originList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.url({ protocol: /^https?$/ })));

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

    API_HOST: z.string().min(1).default('127.0.0.1'),
    API_PORT: port.default(4000),
    API_METRICS_HOST: z.string().min(1).default('127.0.0.1'),
    API_METRICS_PORT: port.default(4001),
    API_DOCS_ENABLED: booleanFromString.optional(),
    API_BODY_LIMIT: z
      .string()
      .regex(/^\d+(b|kb|mb)$/i, 'use a size like 100kb or 1mb')
      .default('100kb'),
    // Number of reverse proxies in front of the API (0 locally; CloudFront + ALB in AWS).
    // Required to read the real client IP from X-Forwarded-For safely.
    API_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    API_SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),

    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    LOG_PRETTY: booleanFromString.default(false),

    MONGO_URL: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://')
      // Without a database name the driver silently uses "test" (seen on the
      // first dev deploy, where a least-privilege user then got "not allowed").
      .regex(
        /^mongodb(\+srv)?:\/\/[^/?]+\/[^/?]+/,
        'must name the database after the host, e.g. .../streamhub?...',
      ),
    MONGO_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(500).default(5000),

    REDIS_URL: z.string().regex(/^rediss?:\/\//, 'must start with redis:// or rediss://'),

    // Browser origin of the web app. State-changing requests must come from here.
    WEB_ORIGIN: z.url({ protocol: /^https?$/ }).default('http://localhost:5273'),
    // The web app's build (apps/web/dist). Set in the image; locally the Vite
    // dev server serves the app instead and this stays unset (ADR-050).
    WEB_APP_DIR: z.string().min(1).optional(),
    // Extra trusted origins, comma separated (for example Swagger UI on the API port in development).
    CSRF_EXTRA_TRUSTED_ORIGINS: originList.default([]),

    SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
    SESSION_IDLE_TIMEOUT_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .default(30),
    SESSION_ABSOLUTE_TIMEOUT_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 30)
      .default(12),
    COOKIE_SECURE: booleanFromString.optional(),

    // Argon2id cost. Defaults are the OWASP minimum (19 MiB, 2 iterations, 1 lane).
    ARGON2_MEMORY_KIB: z.coerce.number().int().min(19_456).max(1_048_576).default(19_456),
    ARGON2_TIME_COST: z.coerce.number().int().min(2).max(10).default(2),
    ARGON2_PARALLELISM: z.coerce.number().int().min(1).max(8).default(1),

    AUTH_REQUIRE_EMAIL_VERIFICATION: booleanFromString.default(true),
    // Public self-registration. Off: accounts come from administrator
    // invitations only (ADR-049); POST /auth/register then answers 403.
    AUTH_PUBLIC_REGISTRATION: booleanFromString.default(false),
    // Sign-ups wait for a supervisor or admin, who enrols the student by
    // approving (ADR-053). Off: a sign-up is active at once, with no courses.
    AUTH_SIGNUP_APPROVAL: booleanFromString.default(true),
    // Staff (teachers, supervisors, admins) must sign in with an address on
    // this domain; students may not use it (ADR-053). Unset: no domain rule.
    STAFF_EMAIL_DOMAIN: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^(?=.{3,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/, 'must be a domain name')
      .optional(),
    // Cloudflare Turnstile bot check on sign-up and teacher applications.
    // Set both or neither; without them the forms rely on rate limits,
    // email verification and human review.
    TURNSTILE_SITE_KEY: z.string().min(1).max(100).optional(),
    TURNSTILE_SECRET_KEY: z.string().min(1).max(200).optional(),
    // Requests per client IP to login/register per window.
    AUTH_IP_LIMIT: z.coerce.number().int().min(1).default(20),
    AUTH_IP_WINDOW_SECONDS: z.coerce.number().int().min(1).default(900),
    // Failed logins per email address per window, regardless of whether the account exists.
    AUTH_ACCOUNT_FAILURE_LIMIT: z.coerce.number().int().min(1).default(10),
    AUTH_ACCOUNT_FAILURE_WINDOW_SECONDS: z.coerce.number().int().min(1).default(900),
    // Emails per address per hour from resend-verification and forgot-password
    // (stops an attacker from mail-bombing someone through our app).
    AUTH_EMAIL_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(3),
    EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(240).default(30),
    // How long an invitation link stays valid (an administrator can resend it).
    INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(336).default(72),

    // Encrypts TOTP seeds at rest (HKDF-derived AES-256-GCM key). Required:
    // the API must not start without it rather than store seeds in clear.
    MFA_ENCRYPTION_KEY: z.string().min(32, 'must be at least 32 characters'),
    MFA_ISSUER: z.string().min(1).max(40).default('StreamHub'),
    AUTH_MFA_FAILURE_LIMIT: z.coerce.number().int().min(1).default(10),
    AUTH_MFA_FAILURE_WINDOW_SECONDS: z.coerce.number().int().min(1).default(900),

    // smtp: Mailpit locally (or any SMTP relay). ses: Amazon SES API with the
    // instance or task role, so there is no SMTP password anywhere (ADR-050).
    MAIL_TRANSPORT: z.enum(['smtp', 'ses']).default('smtp'),
    SES_REGION: z.string().min(1).optional(),
    SMTP_HOST: z.string().min(1).default('127.0.0.1'),
    SMTP_PORT: port.default(1025),
    SMTP_SECURE: booleanFromString.default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().min(3).default('StreamHub <no-reply@streamhub.local>'),

    // Object storage (ADR-044). Locally: MinIO-compatible storage with an
    // endpoint and keys. On AWS: leave S3_ENDPOINT and both keys unset, and the
    // SDK uses the instance or task role, so there is no storage secret at all.
    S3_ENDPOINT: z.url({ protocol: /^https?$/ }).optional(),
    S3_REGION: z.string().min(1).default('eu-west-1'),
    S3_FORCE_PATH_STYLE: booleanFromString.default(false),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    S3_BUCKET_UPLOADS: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name')
      .optional(),
    /**
     * Transcoded output (HLS and posters), written by the worker. Optional in
     * production until the media bucket exists: without it, playback stays on
     * the uploaded source file.
     */
    S3_BUCKET_MEDIA: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name')
      .optional(),
    // Database backups (ADR-057): only the backup and restore commands use it.
    S3_BUCKET_BACKUPS: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name')
      .optional(),
    // Coursework virus scan (ADR-058). "required": a file is only handed out
    // once GuardDuty tagged it clean. "off": no scanner (local development).
    COURSEWORK_MALWARE_SCAN: z.enum(['off', 'required']).default('off'),

    // Uploads. Parts must be at least 5 MiB (S3 rule, except the last one) and
    // an upload has at most 10,000 parts.
    UPLOAD_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1024 * 1024)
      .max(50 * 1024 ** 3)
      .default(2 * 1024 ** 3),
    UPLOAD_PART_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(5 * 1024 * 1024)
      .max(512 * 1024 * 1024)
      .default(16 * 1024 * 1024),
    UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    UPLOAD_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(72).default(24),

    // Playback (Phase 5): how long a signed media URL works. Long enough for a
    // film with seeking; the player asks for a new URL when one expires.
    PLAYBACK_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(43_200).default(3600),

    // Processing (Phase 6, ADR-047).
    /** Tries per video before it is marked FAILED (transient errors only). */
    TRANSCODE_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
    /** A video still PROCESSING after this, with no live job, is marked FAILED. */
    TRANSCODE_STUCK_MINUTES: z.coerce.number().int().min(10).max(1440).default(360),

    // Starting workers (Phase 6b, ADR-048). `none`: the worker runs on its own
    // (local Compose). `ecs`: the API starts Fargate tasks when jobs wait.
    WORKER_LAUNCHER: z.enum(['none', 'ecs']).default('none'),
    AWS_REGION: z.string().min(1).default('eu-west-1'),
    ECS_CLUSTER: z.string().min(1).optional(),
    /** Task definition family; the latest active revision is used. */
    ECS_TASK_FAMILY: z.string().min(1).optional(),
    /** Comma-separated subnet IDs for the task's network interface. */
    ECS_SUBNETS: z
      .string()
      .regex(/^subnet-[0-9a-f]+(,subnet-[0-9a-f]+)*$/)
      .optional(),
    /** Comma-separated security group IDs for the task. */
    ECS_SECURITY_GROUPS: z
      .string()
      .regex(/^sg-[0-9a-f]+(,sg-[0-9a-f]+)*$/)
      .optional(),
    /** Public IP for the task: needed in a public subnet without a NAT gateway. */
    ECS_ASSIGN_PUBLIC_IP: booleanFromString.default(true),
    /** At most this many worker tasks at once (cost guard; Fargate quotas count vCPUs). */
    ECS_MAX_TASKS: z.coerce.number().int().min(1).max(10).default(1),
  })
  .transform((env) => ({
    ...env,
    // API docs are on by default everywhere except production.
    API_DOCS_ENABLED: env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production',
    // Secure cookies are mandatory in production; locally the site is plain HTTP.
    COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
    // A default bucket name is convenient locally and wrong in production.
    S3_BUCKET_UPLOADS:
      env.S3_BUCKET_UPLOADS ?? (env.NODE_ENV === 'production' ? '' : 'streamhub-uploads'),
    S3_BUCKET_MEDIA:
      env.S3_BUCKET_MEDIA ?? (env.NODE_ENV === 'production' ? undefined : 'streamhub-media'),
  }))
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.LOG_PRETTY) {
      ctx.addIssue({
        code: 'custom',
        path: ['LOG_PRETTY'],
        message: 'must be false in production (structured JSON logs only)',
      });
    }
    if (env.NODE_ENV === 'production' && !env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message: 'must be true in production',
      });
    }
    if (!env.S3_BUCKET_UPLOADS) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_BUCKET_UPLOADS'],
        message: 'is required in production',
      });
    }
    if (Boolean(env.TURNSTILE_SITE_KEY) !== Boolean(env.TURNSTILE_SECRET_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['TURNSTILE_SITE_KEY'],
        message: 'set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither',
      });
    }
    if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_ACCESS_KEY_ID'],
        message:
          'set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither (role credentials)',
      });
    }
    if (env.WORKER_LAUNCHER === 'ecs') {
      for (const key of [
        'ECS_CLUSTER',
        'ECS_TASK_FAMILY',
        'ECS_SUBNETS',
        'ECS_SECURITY_GROUPS',
      ] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'is required when WORKER_LAUNCHER=ecs',
          });
        }
      }
    }
    if (Math.ceil(env.UPLOAD_MAX_BYTES / env.UPLOAD_PART_SIZE_BYTES) > 10_000) {
      ctx.addIssue({
        code: 'custom',
        path: ['UPLOAD_PART_SIZE_BYTES'],
        message: 'too small for UPLOAD_MAX_BYTES (S3 allows at most 10,000 parts)',
      });
    }
    if (env.NODE_ENV === 'production' && !env.WEB_ORIGIN.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['WEB_ORIGIN'],
        message: 'must use https in production',
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Parses and validates configuration. Error messages name the variable and the
 * rule that failed, but never echo the supplied value (it may be a secret).
 */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const key = issue.path.join('.') || '(root)';
      const reason =
        issue.code === 'invalid_type' && issue.input === undefined ? 'is required' : issue.message;
      return `${key}: ${reason}`;
    });
    throw new ConfigError(issues);
  }
  return result.data;
}
