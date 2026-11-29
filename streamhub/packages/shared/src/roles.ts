/**
 * Roles are a closed set. Authorization decisions are made on the server
 * from the role stored in the user's database record, never from a value
 * supplied by the client.
 *
 * STUDENT: watches the courses they are enrolled in. TEACHER: also manages
 * the lessons of the courses they teach. ADMIN: everything (ADR-049).
 * Accounts created before ADR-049 had the role USER; the data migration
 * (apps/api/src/database/migrations.ts) turns them into STUDENT.
 */
export const ROLES = ['STUDENT', 'TEACHER', 'ADMIN'] as const;

export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}
