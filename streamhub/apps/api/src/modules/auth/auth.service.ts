import { createHash } from 'node:crypto';
import type {
  ChangePasswordBody,
  LoginBody,
  RegisterBody,
  ResetPasswordBody,
} from '@streamhub/contracts';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { AppError } from '../../common/errors.ts';
import { sendInBackground, type Mailer } from '../../infrastructure/mailer.ts';
import { hit } from '../../middleware/rate-limit.ts';
import { assertAddressFitsRole } from '../../common/staff-domain.ts';
import type { RegistrationService } from '../registrations/registrations.service.ts';
import { UserModel, type UserDocument, inboxOf } from '../users/user.model.ts';
import {
  accountDeactivatedEmail,
  alreadyRegisteredEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verificationEmail,
} from './emails.ts';
import type { LoginThrottle } from './login-throttle.ts';
import type { PasswordHasher } from './password.ts';
import { assertPasswordAcceptable } from './password-policy.ts';
import { revokeAllSessions } from './sessions.service.ts';
import type { TokenStore } from './tokens.ts';

export const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

export const invalidToken = () =>
  new AppError(
    400,
    'INVALID_TOKEN',
    'This link is invalid or has expired. Please request a new one.',
  );

/** Stable, non-reversible identifier for an email in logs (emails are personal data). */
export const emailFingerprint = (email: string) =>
  createHash('sha256').update(email).digest('hex').slice(0, 16);

/** Active accounts and sign-ups waiting for review may reset a forgotten password. */
const canReset = (user: Pick<UserDocument, 'status'>) =>
  user.status === 'ACTIVE' || user.status === 'PENDING';

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

export type AuthService = ReturnType<typeof createAuthService>;

export function createAuthService(deps: {
  hasher: PasswordHasher;
  throttle: LoginThrottle;
  logger: Logger;
  mailer: Mailer;
  redis: Redis;
  verificationTokens: TokenStore;
  resetTokens: TokenStore;
  /** Student sign-up review (ADR-053); used when settings.signupApproval is on. */
  signups?: Pick<RegistrationService, 'assertRequestable' | 'recordStudentSignup'>;
  settings: {
    signupApproval?: boolean;
    staffDomain?: string | undefined;
    requireEmailVerification: boolean;
    webOrigin: string;
    emailLimitPerHour: number;
    verificationTtlHours: number;
    resetTtlMinutes: number;
  };
}) {
  const { hasher, throttle, mailer, settings } = deps;
  const log = deps.logger.child({ component: 'auth' });
  const send = (message: Parameters<typeof sendInBackground>[1], event: string) =>
    sendInBackground(mailer, message, log, event);

  /**
   * Limits emails triggered for one address, whether or not it has an
   * account, so the app cannot be used to flood someone's inbox. Over the
   * limit the request still gets the normal response; the email is skipped.
   */
  async function emailAllowed(email: string, kind: string): Promise<boolean> {
    const { count } = await hit(deps.redis, `mail:${kind}:${emailFingerprint(email)}`, 3600);
    if (count > settings.emailLimitPerHour) {
      log.warn(
        { event: 'auth.email.limited', kind, email: emailFingerprint(email) },
        'email rate limit reached',
      );
      return false;
    }
    return true;
  }

  async function sendVerification(user: UserDocument): Promise<void> {
    const token = await deps.verificationTokens.issue(user._id);
    send(
      verificationEmail(
        inboxOf(user),
        user.displayName,
        settings.webOrigin,
        token,
        settings.verificationTtlHours,
        user.status === 'PENDING',
      ),
      'auth.email.verification',
    );
  }

  /**
   * Final step of every successful sign-in. Reloads the user so a deactivation
   * between the password step and the second factor is respected.
   */
  async function completeLogin(userId: string, method: 'password' | 'totp' | 'recovery') {
    const user = await UserModel.findById(userId).exec();
    if (!user || user.status !== 'ACTIVE') throw invalidCredentials();
    user.lastLoginAt = new Date();
    await user.save();
    log.info({ event: 'auth.login.succeeded', userId, method }, 'login succeeded');
    return user;
  }

  return {
    /**
     * Creates an account. The response is identical whether or not the email
     * is already registered. A new account gets a verification email; an
     * existing owner gets a notice instead, so they learn about the attempt
     * and nobody else learns the account exists.
     */
    async register(input: RegisterBody): Promise<void> {
      assertPasswordAcceptable(input.password, input.email);
      assertAddressFitsRole('STUDENT', input.email, settings.staffDomain);
      // With approval on, the sign-up must ask for something to review.
      // Checked before any account lookup, so it says nothing about accounts.
      const review = settings.signupApproval && deps.signups ? deps.signups : undefined;
      if (review) await review.assertRequestable(input.courseIds, input.packId);
      // Hash first, even for duplicates, so both paths take the same time.
      const passwordHash = await hasher.hash(input.password);
      try {
        const user = await UserModel.create({
          email: input.email,
          passwordHash,
          displayName: input.displayName,
          status: review ? 'PENDING' : 'ACTIVE',
        });
        if (review) {
          try {
            await review.recordStudentSignup(user, input.courseIds, input.packId);
          } catch (err) {
            // No account without its review request: it could never be approved.
            await UserModel.deleteOne({ _id: user._id, status: 'PENDING' });
            throw err;
          }
        }
        log.info(
          { event: 'auth.register', userId: user._id.toString(), status: user.status },
          'account created',
        );
        await sendVerification(user);
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        log.info(
          { event: 'auth.register.duplicate', email: emailFingerprint(input.email) },
          'email already registered',
        );
        const existing = await UserModel.findOne({ email: input.email }).exec();
        if (existing && (await emailAllowed(input.email, 'duplicate'))) {
          send(
            alreadyRegisteredEmail(inboxOf(existing), existing.displayName, settings.webOrigin),
            'auth.email.duplicate',
          );
        }
      }
    },

    async verifyEmail(token: string): Promise<void> {
      const userId = await deps.verificationTokens.consume(token);
      if (!userId) throw invalidToken();
      await UserModel.updateOne(
        { _id: userId, emailVerifiedAt: null },
        { $set: { emailVerifiedAt: new Date() } },
      );
      log.info({ event: 'auth.email.verified', userId: userId.toString() }, 'email verified');
    },

    /** Always succeeds from the caller's point of view (no account enumeration). */
    async resendVerification(email: string): Promise<void> {
      if (!(await emailAllowed(email, 'verification'))) return;
      const user = await UserModel.findOne({ email }).exec();
      if (
        user &&
        !user.emailVerifiedAt &&
        (user.status === 'ACTIVE' || user.status === 'PENDING')
      ) {
        await sendVerification(user);
      }
    },

    /** Always succeeds from the caller's point of view (no account enumeration). */
    async forgotPassword(email: string): Promise<void> {
      if (!(await emailAllowed(email, 'reset'))) return;
      const user = await UserModel.findOne({ email }).exec();
      if (!user || !canReset(user)) {
        log.info(
          { event: 'auth.password.reset_requested_unknown', email: emailFingerprint(email) },
          'reset for unknown email',
        );
        return;
      }
      const token = await deps.resetTokens.issue(user._id);
      send(
        passwordResetEmail(
          inboxOf(user),
          user.displayName,
          settings.webOrigin,
          token,
          settings.resetTtlMinutes,
        ),
        'auth.email.reset',
      );
      log.info(
        { event: 'auth.password.reset_requested', userId: user._id.toString() },
        'password reset requested',
      );
    },

    /**
     * Sets a new password from a reset link. Every existing session is
     * revoked: if an attacker was signed in, resetting the password must
     * throw them out. Completing a reset also proves control of the inbox,
     * so the email counts as verified.
     */
    async resetPassword(input: ResetPasswordBody): Promise<void> {
      // Validate the new password before using up the token, so a rejected
      // password does not force the user to request another email.
      const pendingUserId = await deps.resetTokens.peek(input.token);
      if (!pendingUserId) throw invalidToken();
      const user = await UserModel.findById(pendingUserId).select('+passwordHash').exec();
      if (!user || !canReset(user)) throw invalidToken();
      assertPasswordAcceptable(input.password, user.email);
      // Atomic single use: of two concurrent requests, only one gets the token.
      const userId = await deps.resetTokens.consume(input.token);
      if (!userId?.equals(user._id)) throw invalidToken();

      user.passwordHash = await hasher.hash(input.password);
      user.passwordChangedAt = new Date();
      user.emailVerifiedAt ??= new Date();
      await user.save();
      await deps.resetTokens.revokeAll(user._id);
      const revoked = await revokeAllSessions(user._id.toString());
      await throttle.reset(user.email);

      log.info(
        { event: 'auth.password.reset', userId: user._id.toString(), revokedSessions: revoked },
        'password reset',
      );
      send(passwordChangedEmail(inboxOf(user), user.displayName), 'auth.email.password_changed');
    },

    /**
     * Changes the password of a signed-in user. Requires the current password
     * (a stolen session alone must not be enough to take over the account).
     * The caller rotates the current session and revokes the others.
     */
    async changePassword(userId: string, input: ChangePasswordBody): Promise<UserDocument> {
      const user = await UserModel.findById(userId).select('+passwordHash').exec();
      if (!user?.passwordHash || !(await hasher.verify(user.passwordHash, input.currentPassword))) {
        throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'The current password is incorrect');
      }
      assertPasswordAcceptable(input.newPassword, user.email);
      user.passwordHash = await hasher.hash(input.newPassword);
      user.passwordChangedAt = new Date();
      await user.save();
      await deps.resetTokens.revokeAll(user._id);
      log.info({ event: 'auth.password.changed', userId }, 'password changed');
      send(passwordChangedEmail(inboxOf(user), user.displayName), 'auth.email.password_changed');
      return user;
    },

    /** Deactivates the signed-in user's account after re-checking the password. */
    async deactivate(userId: string, password: string): Promise<void> {
      const user = await UserModel.findById(userId).select('+passwordHash').exec();
      if (!user?.passwordHash || !(await hasher.verify(user.passwordHash, password))) {
        throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'The password is incorrect');
      }
      user.status = 'DEACTIVATED';
      await user.save();
      const revoked = await revokeAllSessions(userId);
      log.info(
        { event: 'auth.account.deactivated', userId, revokedSessions: revoked },
        'account deactivated',
      );
      send(accountDeactivatedEmail(inboxOf(user), user.displayName), 'auth.email.deactivated');
    },

    /**
     * Verifies credentials. Unknown email and wrong password produce the same
     * error after the same amount of work (a dummy Argon2 verification), so
     * neither the message nor the response time reveals whether an account exists.
     */
    async login(input: LoginBody): Promise<{ user: UserDocument; mfaRequired: boolean }> {
      await throttle.assertAllowed(input.email);

      const user = await UserModel.findOne({ email: input.email }).select('+passwordHash').exec();
      // An invited account has no password yet: it fails exactly like an
      // unknown email (same message, same work), until the invitation is accepted.
      const passwordHash = user?.passwordHash;
      const valid = passwordHash
        ? await hasher.verify(passwordHash, input.password)
        : await hasher.verifyAgainstDummy(input.password);

      if (!user || !passwordHash || !valid) {
        await throttle.recordFailure(input.email);
        log.warn(
          { event: 'auth.login.failed', email: emailFingerprint(input.email) },
          'login failed',
        );
        throw invalidCredentials();
      }

      await throttle.reset(input.email);

      // Only reachable with the correct password, so these do not leak
      // account existence to an attacker who is guessing.
      if (user.status !== 'ACTIVE' && user.status !== 'PENDING') {
        log.warn(
          { event: 'auth.login.blocked', reason: 'deactivated', userId: user._id.toString() },
          'login blocked',
        );
        throw new AppError(403, 'ACCOUNT_DEACTIVATED', 'This account has been deactivated');
      }
      if (settings.requireEmailVerification && !user.emailVerifiedAt) {
        log.info(
          { event: 'auth.login.blocked', reason: 'unverified', userId: user._id.toString() },
          'login blocked',
        );
        throw new AppError(
          403,
          'EMAIL_NOT_VERIFIED',
          'Please verify your email address before signing in',
        );
      }
      if (user.status === 'PENDING') {
        log.info(
          { event: 'auth.login.blocked', reason: 'pending', userId: user._id.toString() },
          'login blocked',
        );
        throw new AppError(
          403,
          'ACCOUNT_PENDING',
          'Your sign-up is waiting for approval. We will email you when it is approved.',
        );
      }

      if (hasher.needsRehash(passwordHash)) {
        user.passwordHash = await hasher.hash(input.password);
        await user.save();
        log.info(
          { event: 'auth.password.rehashed', userId: user._id.toString() },
          'password hash upgraded',
        );
      }

      if (user.mfa?.enabledAt) {
        // Password is right, but the sign-in is not complete until the second
        // factor is verified (POST /auth/mfa/verify).
        log.info({ event: 'auth.mfa.challenged', userId: user._id.toString() }, 'mfa required');
        return { user, mfaRequired: true as const };
      }
      return {
        user: await completeLogin(user._id.toString(), 'password'),
        mfaRequired: false as const,
      };
    },

    completeLogin,
  };
}
