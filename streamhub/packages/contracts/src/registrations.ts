import { z } from 'zod';
import { displayNameSchema, emailSchema } from './auth.ts';
import { objectIdSchema, paginationQuerySchema } from './catalog.ts';
import { COURSE_LEVELS } from './courses.ts';

/**
 * Sign-up requests and their review (ADR-053).
 *
 * STUDENT: created by POST /auth/register with the courses (or pack) asked
 * for; a supervisor or admin approves, which activates the account and
 * enrols the student. TEACHER: created by POST /teacher-applications; an
 * admin approves with the school address the teacher will sign in with,
 * and the activation link goes to the personal address they applied with.
 */
export const REGISTRATION_KINDS = ['STUDENT', 'TEACHER'] as const;
export const REGISTRATION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export const teacherApplicationBodySchema = z.strictObject({
  name: displayNameSchema,
  email: emailSchema,
  subjects: z.string().trim().min(2).max(500),
  message: z.string().trim().max(2000).default(''),
  turnstileToken: z.string().min(1).max(2048).optional(),
});

export const registrationsQuerySchema = paginationQuerySchema.extend({
  kind: z.enum(REGISTRATION_KINDS).default('STUDENT'),
  status: z.enum(REGISTRATION_STATUSES).default('PENDING'),
});

/** Teachers need the school address they will sign in with; students nothing. */
export const approveRegistrationBodySchema = z.strictObject({
  loginEmail: emailSchema.optional(),
});

export const rejectRegistrationBodySchema = z.strictObject({
  reason: z.string().trim().max(500).default(''),
});

const courseRefSchema = z.object({ id: objectIdSchema, title: z.string() });

export const registrationDtoSchema = z.object({
  id: objectIdSchema,
  kind: z.enum(REGISTRATION_KINDS),
  status: z.enum(REGISTRATION_STATUSES),
  name: z.string(),
  email: z.string(),
  /** Students: whether they confirmed their address yet (required before approval). */
  emailVerified: z.boolean(),
  courses: z.array(courseRefSchema),
  pack: courseRefSchema.nullable(),
  subjects: z.string(),
  message: z.string(),
  createdAt: z.string(),
  reviewedAt: z.string().nullable(),
  reviewedBy: z.object({ id: objectIdSchema, displayName: z.string() }).nullable(),
  reason: z.string(),
});

// Packs ---------------------------------------------------------------------

export const PACK_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;

export const createPackBodySchema = z.strictObject({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(2000).default(''),
  courseIds: z.array(objectIdSchema).min(1).max(20),
});

export const updatePackBodySchema = z
  .strictObject({
    title: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().max(2000).optional(),
    courseIds: z.array(objectIdSchema).min(1).max(20).optional(),
    status: z.enum(PACK_STATUSES).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'nothing to update');

export const packDtoSchema = z.object({
  id: objectIdSchema,
  title: z.string(),
  description: z.string(),
  status: z.enum(PACK_STATUSES),
  courses: z.array(courseRefSchema),
});

// Public catalogue (signed out) -----------------------------------------------

export const publicCourseDtoSchema = z.object({
  id: objectIdSchema,
  title: z.string(),
  description: z.string(),
  subject: z.string().nullable(),
  level: z.enum(COURSE_LEVELS).nullable(),
  teachers: z.array(z.string()),
});

export const publicCatalogueDtoSchema = z.object({
  courses: z.array(publicCourseDtoSchema),
  packs: z.array(packDtoSchema),
});

/** What the sign-up pages need to know before showing a form. */
export const registrationOptionsDtoSchema = z.object({
  open: z.boolean(),
  approval: z.boolean(),
  turnstileSiteKey: z.string().nullable(),
});

export type TeacherApplicationBody = z.infer<typeof teacherApplicationBodySchema>;
export type RegistrationsQuery = z.infer<typeof registrationsQuerySchema>;
export type ApproveRegistrationBody = z.infer<typeof approveRegistrationBodySchema>;
export type RejectRegistrationBody = z.infer<typeof rejectRegistrationBodySchema>;
export type RegistrationDto = z.infer<typeof registrationDtoSchema>;
export type CreatePackBody = z.infer<typeof createPackBodySchema>;
export type UpdatePackBody = z.infer<typeof updatePackBodySchema>;
export type PackDto = z.infer<typeof packDtoSchema>;
export type PublicCourseDto = z.infer<typeof publicCourseDtoSchema>;
export type PublicCatalogueDto = z.infer<typeof publicCatalogueDtoSchema>;
export type RegistrationOptionsDto = z.infer<typeof registrationOptionsDtoSchema>;
