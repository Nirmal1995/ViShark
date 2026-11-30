import type { AcceptInvitationBody, InviteUserBody } from '@streamhub/contracts';
import type { Logger } from 'pino';
import { AppError, notFound } from '../../common/errors.ts';
import { assertAddressFitsRole } from '../../common/staff-domain.ts';
import { sendInBackground, type Mailer } from '../../infrastructure/mailer.ts';
import { UserModel, type UserDocument, inboxOf } from '../users/user.model.ts';
import { emailFingerprint, invalidToken } from './auth.service.ts';
import { invitationEmail } from './emails.ts';
import type { PasswordHasher } from './password.ts';
import { assertPasswordAcceptable } from './password-policy.ts';
import type { TokenStore } from './tokens.ts';

export type InvitationService = ReturnType<typeof createInvitationService>;

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

/**
 * Accounts are created by administrators (ADR-049). An invited account has
 * no password and cannot sign in; the person activates it by choosing a
 * password from the single-use link in the invitation email. Accepting also
 * proves control of the inbox, so the email counts as verified.
 */
export function createInvitationService(deps: {
  hasher: PasswordHasher;
  tokens: TokenStore;
  mailer: Mailer;
  logger: Logger;
  settings: { webOrigin: string; ttlHours: number; staffDomain?: string | undefined };
}) {
  const { hasher, tokens, settings } = deps;
  const log = deps.logger.child({ component: 'invitations' });

  async function sendInvitation(user: UserDocument): Promise<void> {
    // Issuing a new token deletes the previous one: only the latest link works.
    const token = await tokens.issue(user._id);
    sendInBackground(
      deps.mailer,
      invitationEmail(
        inboxOf(user),
        user.displayName,
        user.role,
        settings.webOrigin,
        token,
        settings.ttlHours,
        user.email,
      ),
      log,
      'auth.email.invitation',
    );
  }

  return {
    /** Administrators know who has an account, so a duplicate is a plain conflict here. */
    async invite(input: InviteUserBody): Promise<UserDocument> {
      let user: UserDocument;
      try {
        assertAddressFitsRole(input.role, input.email, settings.staffDomain);
        user = await UserModel.create({
          email: input.email,
          displayName: input.displayName,
          role: input.role,
          status: 'INVITED',
          contactEmail:
            input.contactEmail && input.contactEmail !== input.email ? input.contactEmail : null,
        });
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
      }
      await sendInvitation(user);
      log.info(
        { event: 'auth.invitation.sent', userId: user._id.toString(), role: user.role },
        'invitation sent',
      );
      return user;
    },

    async resend(userId: string): Promise<void> {
      const user = await UserModel.findById(userId).exec();
      if (!user) throw notFound();
      if (user.status !== 'INVITED') {
        throw new AppError(409, 'NOT_INVITED', 'This account has already been activated');
      }
      await sendInvitation(user);
      log.info({ event: 'auth.invitation.resent', userId }, 'invitation resent');
    },

    /** Withdraws pending links, for example when an invited account is deactivated. */
    async revoke(user: Pick<UserDocument, '_id'>): Promise<void> {
      await tokens.revokeAll(user._id);
    },

    async accept(input: AcceptInvitationBody): Promise<void> {
      // Check the password before using up the token, so a rejected password
      // does not cost the person their link.
      const pendingUserId = await tokens.peek(input.token);
      if (!pendingUserId) throw invalidToken();
      const user = await UserModel.findById(pendingUserId).exec();
      if (!user || user.status !== 'INVITED') throw invalidToken();
      assertPasswordAcceptable(input.password, user.email);
      // Atomic single use: of two concurrent requests, only one gets the token.
      const userId = await tokens.consume(input.token);
      if (!userId?.equals(user._id)) throw invalidToken();

      const now = new Date();
      // Only an account that is still INVITED is activated: an administrator
      // may have deactivated it in the meantime.
      const activated = await UserModel.updateOne(
        { _id: user._id, status: 'INVITED' },
        {
          $set: {
            passwordHash: await hasher.hash(input.password),
            status: 'ACTIVE',
            emailVerifiedAt: now,
            passwordChangedAt: now,
          },
        },
      );
      if (activated.modifiedCount !== 1) throw invalidToken();
      await tokens.revokeAll(user._id);
      log.info(
        {
          event: 'auth.invitation.accepted',
          userId: user._id.toString(),
          email: emailFingerprint(user.email),
        },
        'invitation accepted',
      );
    },
  };
}
