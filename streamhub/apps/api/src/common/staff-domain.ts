import { STAFF_ROLES, type Role } from '@streamhub/shared';
import { invalidField } from './errors.ts';

/**
 * The staff address rule (ADR-053). With a staff domain configured, teachers,
 * supervisors and admins sign in with an address on it, and nobody else may
 * use one: a student account called head@school would look like staff to
 * every person it emails. Checked whenever an account is created or its role
 * changes; accounts that predate the rule keep working.
 */
export function isStaffAddress(email: string, domain: string | undefined): boolean {
  return Boolean(domain) && email.toLowerCase().endsWith(`@${domain}`);
}

export function assertAddressFitsRole(
  role: Role,
  email: string,
  domain: string | undefined,
  path = 'email',
): void {
  if (!domain) return;
  const staffRole = (STAFF_ROLES as readonly Role[]).includes(role);
  const staffAddress = isStaffAddress(email, domain);
  if (staffRole && !staffAddress) {
    throw invalidField(path, `staff sign in with an @${domain} address`);
  }
  if (!staffRole && staffAddress) {
    throw invalidField(path, `@${domain} addresses are for staff; use a personal address`);
  }
}
