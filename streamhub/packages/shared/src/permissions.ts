import type { Role } from './roles.ts';

/**
 * Permissions are what the code checks; roles are bundles of permissions.
 * Route handlers ask "can this user do X?", never "is this user an admin?",
 * so adding a role (for example a moderator) later means editing this table,
 * not every route.
 *
 * "own" permissions only allow acting on resources the user owns; the
 * ownership check itself happens in the service layer with the resource.
 */
export const PERMISSIONS = [
  'video:read',
  // Every video, in any course (administrators).
  'video:manage',
  // The lessons of the courses the user teaches; the course check happens in
  // the service layer (ADR-049).
  'lesson:manage-own',
  // The user's own courses (enrolled or teaching).
  'course:read',
  // Create courses, assign teachers, enrol students.
  'course:manage',
  'category:manage',
  'user:manage',
  'audit:read',
  'stats:read',
  'profile:manage-own',
  'sessions:manage-own',
  'favourites:manage-own',
  'history:manage-own',
  // Enrol in two-factor authentication. Admins and teachers (ADR-030, ADR-049).
  'mfa:manage-own',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const STUDENT_PERMISSIONS: readonly Permission[] = [
  'video:read',
  'course:read',
  'profile:manage-own',
  'sessions:manage-own',
  'favourites:manage-own',
  'history:manage-own',
];

/** Teachers see student data (and later grade work), so they may protect their account with MFA. */
const TEACHER_PERMISSIONS: readonly Permission[] = [
  ...STUDENT_PERMISSIONS,
  'lesson:manage-own',
  'mfa:manage-own',
];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  STUDENT: STUDENT_PERMISSIONS,
  TEACHER: TEACHER_PERMISSIONS,
  ADMIN: PERMISSIONS,
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
