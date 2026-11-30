import type { Role } from '../api/types.ts';

export const ROLE_LABEL: Record<Role, string> = {
  STUDENT: 'Student',
  TEACHER: 'Teacher',
  SUPERVISOR: 'Supervisor',
  ADMIN: 'Administrator',
};
