import type { RequestHandler, Response, Router } from 'express';
import type { Redis } from 'ioredis';
import type { MongoClient } from 'mongodb';
import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.ts';
import type { Mailer } from '../../infrastructure/mailer.ts';
import { loadUser } from '../../middleware/authenticate.ts';
import { csrfProtection } from '../../middleware/csrf.ts';
import { requireDatabase } from '../../middleware/require-database.ts';
import { adminUsersRouter } from '../users/admin-users.routes.ts';
import { usersRouter } from '../users/users.routes.ts';
import { authRouter } from './auth.routes.ts';
import { createAuthService } from './auth.service.ts';
import { createInvitationService } from './invitations.service.ts';
import { createTurnstile, type BotCheck } from '../../infrastructure/turnstile.ts';
import {
  adminPacksRouter,
  adminRegistrationsRouter,
  publicRegistrationRouter,
} from '../registrations/registrations.routes.ts';
import { createRegistrationService } from '../registrations/registrations.service.ts';
import { createLoginThrottle } from './login-throttle.ts';
import { mfaRouter } from './mfa.routes.ts';
import { createMfaService } from './mfa.service.ts';
import { createSecretBox } from './secret-box.ts';
import { createPasswordHasher } from './password.ts';
import {
  cookieName,
  createSessionMiddleware,
  sessionPolicyFromConfig,
  sessionTimeouts,
  type SessionPolicy,
} from './session.ts';
import {
  EmailVerificationTokenModel,
  InvitationTokenModel,
  PasswordResetTokenModel,
  createTokenStore,
} from './tokens.ts';

export type AuthModuleConfig = Pick<
  AppConfig,
  | 'SESSION_SECRET'
  | 'COOKIE_SECURE'
  | 'SESSION_IDLE_TIMEOUT_MINUTES'
  | 'SESSION_ABSOLUTE_TIMEOUT_HOURS'
  | 'WEB_ORIGIN'
  | 'CSRF_EXTRA_TRUSTED_ORIGINS'
  | 'ARGON2_MEMORY_KIB'
  | 'ARGON2_TIME_COST'
  | 'ARGON2_PARALLELISM'
  | 'AUTH_REQUIRE_EMAIL_VERIFICATION'
  | 'AUTH_PUBLIC_REGISTRATION'
  | 'AUTH_SIGNUP_APPROVAL'
  | 'STAFF_EMAIL_DOMAIN'
  | 'TURNSTILE_SITE_KEY'
  | 'TURNSTILE_SECRET_KEY'
  | 'INVITATION_TTL_HOURS'
  | 'AUTH_IP_LIMIT'
  | 'AUTH_IP_WINDOW_SECONDS'
  | 'AUTH_ACCOUNT_FAILURE_LIMIT'
  | 'AUTH_ACCOUNT_FAILURE_WINDOW_SECONDS'
  | 'AUTH_EMAIL_LIMIT_PER_HOUR'
  | 'EMAIL_VERIFICATION_TTL_HOURS'
  | 'PASSWORD_RESET_TTL_MINUTES'
  | 'MFA_ENCRYPTION_KEY'
  | 'MFA_ISSUER'
  | 'AUTH_MFA_FAILURE_LIMIT'
  | 'AUTH_MFA_FAILURE_WINDOW_SECONDS'
>;

export type AuthModule = {
  /** Runs before feature routes: database guard, session, timeouts, CSRF, current user. */
  pipeline: RequestHandler[];
  /** Feature routers to mount under /api/v1. */
  routes: { path: string; router: Router }[];
};

export function createAuthModule(deps: {
  config: AuthModuleConfig;
  logger: Logger;
  redis: Redis;
  mailer: Mailer;
  mongoClientPromise: Promise<MongoClient>;
  /** Tests override timeouts to seconds instead of minutes. */
  policy?: SessionPolicy;
  /** Tests move the clock for TOTP replay and drift cases. */
  now?: () => number;
  /** Tests replace the Turnstile check; production builds it from the config. */
  botCheck?: BotCheck;
}): AuthModule {
  const { config } = deps;
  const policy = deps.policy ?? sessionPolicyFromConfig(config);
  const sessionCookie = cookieName(config.COOKIE_SECURE);
  const hasher = createPasswordHasher(config);
  const botCheck =
    deps.botCheck ?? createTurnstile({ secret: config.TURNSTILE_SECRET_KEY, logger: deps.logger });
  const invitations = createInvitationService({
    hasher,
    tokens: createTokenStore(InvitationTokenModel, config.INVITATION_TTL_HOURS * 3_600_000),
    mailer: deps.mailer,
    logger: deps.logger,
    settings: {
      webOrigin: config.WEB_ORIGIN,
      ttlHours: config.INVITATION_TTL_HOURS,
      staffDomain: config.STAFF_EMAIL_DOMAIN,
    },
  });
  const registrations = createRegistrationService({
    invitations,
    mailer: deps.mailer,
    logger: deps.logger,
    settings: { webOrigin: config.WEB_ORIGIN, staffDomain: config.STAFF_EMAIL_DOMAIN },
  });
  const auth = createAuthService({
    hasher,
    throttle: createLoginThrottle(
      deps.redis,
      config.AUTH_ACCOUNT_FAILURE_LIMIT,
      config.AUTH_ACCOUNT_FAILURE_WINDOW_SECONDS,
    ),
    logger: deps.logger,
    mailer: deps.mailer,
    redis: deps.redis,
    verificationTokens: createTokenStore(
      EmailVerificationTokenModel,
      config.EMAIL_VERIFICATION_TTL_HOURS * 3_600_000,
    ),
    resetTokens: createTokenStore(
      PasswordResetTokenModel,
      config.PASSWORD_RESET_TTL_MINUTES * 60_000,
    ),
    signups: registrations,
    settings: {
      signupApproval: config.AUTH_SIGNUP_APPROVAL,
      staffDomain: config.STAFF_EMAIL_DOMAIN,
      requireEmailVerification: config.AUTH_REQUIRE_EMAIL_VERIFICATION,
      webOrigin: config.WEB_ORIGIN,
      emailLimitPerHour: config.AUTH_EMAIL_LIMIT_PER_HOUR,
      verificationTtlHours: config.EMAIL_VERIFICATION_TTL_HOURS,
      resetTtlMinutes: config.PASSWORD_RESET_TTL_MINUTES,
    },
  });
  const mfa = createMfaService({
    box: createSecretBox(config.MFA_ENCRYPTION_KEY),
    hasher,
    redis: deps.redis,
    logger: deps.logger,
    mailer: deps.mailer,
    settings: {
      issuer: config.MFA_ISSUER,
      failureLimit: config.AUTH_MFA_FAILURE_LIMIT,
      failureWindowSeconds: config.AUTH_MFA_FAILURE_WINDOW_SECONDS,
    },
    ...(deps.now ? { now: deps.now } : {}),
  });
  const limits = { ipLimit: config.AUTH_IP_LIMIT, ipWindowSeconds: config.AUTH_IP_WINDOW_SECONDS };
  const clearSessionCookie = (res: Response) =>
    res.clearCookie(sessionCookie, {
      path: '/',
      httpOnly: true,
      secure: config.COOKIE_SECURE,
      sameSite: 'lax',
    });

  return {
    pipeline: [
      requireDatabase,
      createSessionMiddleware({ config, policy, clientPromise: deps.mongoClientPromise }),
      sessionTimeouts(policy),
      csrfProtection([config.WEB_ORIGIN, ...config.CSRF_EXTRA_TRUSTED_ORIGINS]),
      loadUser(sessionCookie),
    ],
    routes: [
      {
        path: '/auth',
        router: authRouter({
          auth,
          invitations,
          redis: deps.redis,
          cookieSecure: config.COOKIE_SECURE,
          publicRegistration: config.AUTH_PUBLIC_REGISTRATION,
          botCheck,
          limits,
        }),
      },
      {
        path: '/',
        router: publicRegistrationRouter({
          registrations,
          botCheck,
          redis: deps.redis,
          limits,
          options: {
            open: config.AUTH_PUBLIC_REGISTRATION,
            approval: config.AUTH_SIGNUP_APPROVAL,
            turnstileSiteKey: config.TURNSTILE_SITE_KEY ?? null,
          },
        }),
      },
      { path: '/admin', router: adminRegistrationsRouter({ registrations }) },
      { path: '/admin', router: adminPacksRouter({ registrations }) },
      // Two-factor endpoints (/auth/mfa/...). The /auth router has no /mfa paths, so requests fall through to this one.
      { path: '/auth/mfa', router: mfaRouter({ auth, mfa, redis: deps.redis, limits }) },
      { path: '/users', router: usersRouter({ auth, clearSessionCookie }) },
      {
        path: '/admin/users',
        router: adminUsersRouter({ invitations, staffDomain: config.STAFF_EMAIL_DOMAIN }),
      },
    ],
  };
}
