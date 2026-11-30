import { describe, expect, it } from 'vitest';
import { PERMISSIONS, can } from './permissions.ts';

describe('can', () => {
  it('lets students read their courses and act on their own data', () => {
    expect(can('STUDENT', 'video:read')).toBe(true);
    expect(can('STUDENT', 'course:read')).toBe(true);
    expect(can('STUDENT', 'profile:manage-own')).toBe(true);
  });

  it.each([
    'video:manage',
    'lesson:manage-own',
    'course:manage',
    'category:manage',
    'user:manage',
    'audit:read',
    'stats:read',
    'mfa:manage-own',
  ] as const)('denies students %s', (permission) => {
    expect(can('STUDENT', permission)).toBe(false);
  });

  it('lets teachers manage their own lessons and enrol in MFA, on top of what students can do', () => {
    expect(can('TEACHER', 'lesson:manage-own')).toBe(true);
    expect(can('TEACHER', 'mfa:manage-own')).toBe(true);
    expect(can('TEACHER', 'course:read')).toBe(true);
  });

  it.each([
    'video:manage',
    'course:manage',
    'category:manage',
    'user:manage',
    'audit:read',
  ] as const)('denies teachers the admin permission %s', (permission) => {
    expect(can('TEACHER', permission)).toBe(false);
  });

  it('lets supervisors review sign-ups and nothing else of the school', () => {
    expect(can('SUPERVISOR', 'registration:review')).toBe(true);
    expect(can('SUPERVISOR', 'mfa:manage-own')).toBe(true);
    for (const permission of [
      'course:read',
      'course:manage',
      'user:manage',
      'video:read',
    ] as const) {
      expect(can('SUPERVISOR', permission)).toBe(false);
    }
  });

  it('keeps sign-up review away from students and teachers', () => {
    expect(can('STUDENT', 'registration:review')).toBe(false);
    expect(can('TEACHER', 'registration:review')).toBe(false);
  });

  it('grants admins every permission', () => {
    for (const permission of PERMISSIONS) expect(can('ADMIN', permission)).toBe(true);
  });
});
