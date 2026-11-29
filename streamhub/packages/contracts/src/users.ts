import { ROLES } from '@streamhub/shared';
import { z } from 'zod';
import { displayNameSchema, emailSchema, emailTokenSchema, passwordSchema } from './auth.ts';
import { objectIdSchema, paginationQuerySchema } from './catalog.ts';

/**
 * Accounts managed by administrators (ADR-049): invitations, the user list,
 * role and status changes. People never create their own account; they
 * accept an invitation and choose a password.
 */
export const USER_STATUSES = ['INVITED', 'ACTIVE', 'DEACTIVATED'] as const;

export const inviteUserBodySchema = z.strictObject({
  email: emailSchema,
  displayName: displayNameSchema,
  role: z.enum(ROLES).default('STUDENT'),
});

export const acceptInvitationBodySchema = z.strictObject({
  token: emailTokenSchema,
  password: passwordSchema,
});

export const adminUsersQuerySchema = paginationQuerySchema.extend({
  role: z.enum(ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  /** Matches the start of the email or display name (case-insensitive). */
  q: z.string().trim().min(2).max(100).optional(),
});

/** An administrator may change the role, or switch an account off and on again. */
export const updateUserBodySchema = z
  .strictObject({
    role: z.enum(ROLES).optional(),
    status: z.enum(['ACTIVE', 'DEACTIVATED']).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'nothing to update');

export const adminUserDtoSchema = z.object({
  id: objectIdSchema,
  email: z.string(),
  displayName: z.string(),
  role: z.enum(ROLES),
  status: z.enum(USER_STATUSES),
  mfaEnabled: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
});

export type InviteUserBody = z.infer<typeof inviteUserBodySchema>;
export type AcceptInvitationBody = z.infer<typeof acceptInvitationBodySchema>;
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type UpdateUserBody = z.infer<typeof updateUserBodySchema>;
export type AdminUserDto = z.infer<typeof adminUserDtoSchema>;
