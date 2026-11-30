import {
  adminUsersQuerySchema,
  idParamsSchema,
  inviteUserBodySchema,
  updateUserBodySchema,
  type AdminUserDto,
  type AdminUsersQuery,
  type InviteUserBody,
  type UpdateUserBody,
} from '@streamhub/contracts';
import { Router } from 'express';
import mongoose from 'mongoose';
import { AppError, notFound } from '../../common/errors.ts';
import { assertAddressFitsRole } from '../../common/staff-domain.ts';
import { ok } from '../../common/http.ts';
import { pageMeta, skipFor } from '../../common/pagination.ts';
import { requireAuth, requirePermission } from '../../middleware/authenticate.ts';
import { validate } from '../../middleware/validate.ts';
import { audit } from '../audit/audit.service.ts';
import type { InvitationService } from '../auth/invitations.service.ts';
import { revokeAllSessions } from '../auth/sessions.service.ts';
import { UserModel, type UserDocument } from './user.model.ts';

type IdParams = { params: { id: string } };

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function toAdminUserDto(
  user: Pick<
    UserDocument,
    '_id' | 'email' | 'displayName' | 'role' | 'status' | 'lastLoginAt' | 'createdAt'
  > & { contactEmail?: string | null; mfa?: { enabledAt?: Date | null } | null },
): AdminUserDto {
  return {
    id: user._id.toString(),
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    status: user.status,
    contactEmail: user.contactEmail ?? null,
    mfaEnabled: Boolean(user.mfa?.enabledAt),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

/**
 * /admin/users: invitations and account administration (ADR-049). Every
 * change is audited. Administrators cannot change their own role or status,
 * so nobody can lock the last administrator out by accident.
 */
export function adminUsersRouter(deps: {
  invitations: InvitationService;
  staffDomain?: string | undefined;
}): Router {
  const router = Router();
  const manage = [requireAuth, requirePermission('user:manage')];

  router.get('/', ...manage, validate({ query: adminUsersQuerySchema }), async (_req, res) => {
    const { query } = res.locals.validated as { query: AdminUsersQuery };
    const filter: Record<string, unknown> = {};
    if (query.role) filter.role = query.role;
    if (query.status) filter.status = query.status;
    if (query.q) {
      // A prefix match the server builds itself; the search text is escaped data.
      const prefix = new RegExp(`^${escapeRegex(query.q)}`, 'i');
      filter.$or = mongoose.trusted([{ email: prefix }, { displayName: prefix }]);
    }
    const [users, total] = await Promise.all([
      UserModel.find(filter)
        .select('email contactEmail displayName role status lastLoginAt createdAt mfa.enabledAt')
        .sort({ createdAt: -1, _id: -1 })
        .skip(skipFor(query))
        .limit(query.pageSize)
        .lean<UserDocument[]>(),
      UserModel.countDocuments(filter),
    ]);
    res
      .set('Cache-Control', 'no-store')
      .json(ok(users.map(toAdminUserDto), pageMeta(query, total)));
  });

  router.post('/', ...manage, validate({ body: inviteUserBodySchema }), async (req, res) => {
    const { body } = res.locals.validated as { body: InviteUserBody };
    const user = await deps.invitations.invite(body);
    await audit(req, {
      action: 'user.invited',
      targetType: 'user',
      targetId: user._id,
      details: { role: user.role },
    });
    res.status(201).json(ok(toAdminUserDto(user)));
  });

  router.post(
    '/:id/invitation',
    ...manage,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as IdParams;
      await deps.invitations.resend(params.id);
      await audit(req, {
        action: 'user.invitation_resent',
        targetType: 'user',
        targetId: params.id,
      });
      res.status(202).json(ok({ message: 'A new invitation has been sent.' }));
    },
  );

  router.patch(
    '/:id',
    ...manage,
    validate({ params: idParamsSchema, body: updateUserBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: UpdateUserBody };
      if (req.user!._id.equals(params.id)) {
        throw new AppError(409, 'SELF_CHANGE', 'You cannot change your own role or status');
      }
      const user = await UserModel.findById(params.id).select('+passwordHash').exec();
      if (!user) throw notFound();
      if (user.status === 'PENDING') {
        throw new AppError(
          409,
          'SIGNUP_PENDING',
          'This sign-up is waiting for review: approve or reject it in the sign-up queue',
        );
      }
      if (body.role && body.role !== user.role) {
        assertAddressFitsRole(body.role, user.email, deps.staffDomain, 'role');
      }
      if (body.status === 'ACTIVE' && user.status === 'INVITED') {
        throw new AppError(
          409,
          'INVITATION_PENDING',
          'An invited account becomes active when the person accepts the invitation',
        );
      }
      const changed: string[] = [];
      if (body.role && body.role !== user.role) {
        user.role = body.role;
        changed.push('role');
      }
      const deactivating = body.status === 'DEACTIVATED' && user.status !== 'DEACTIVATED';
      // Switching back on an account that never chose a password returns it to
      // INVITED (resend the invitation), never to an ACTIVE account without one.
      const status = body.status === 'ACTIVE' && !user.passwordHash ? 'INVITED' : body.status;
      if (status && status !== user.status) {
        user.status = status;
        changed.push('status');
      }
      await user.save();
      // Role changes apply on the next request (the user is loaded fresh each
      // time); a deactivation also ends every session and withdraws invitations.
      if (deactivating) {
        await revokeAllSessions(user._id.toString());
        await deps.invitations.revoke(user);
      }
      await audit(req, {
        action: 'user.updated',
        targetType: 'user',
        targetId: user._id,
        details: { fields: changed.join(','), role: user.role, status: user.status },
      });
      res.json(ok(toAdminUserDto(user)));
    },
  );

  return router;
}
