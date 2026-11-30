import { PROCESSING_STATUSES, PUBLICATION_STATUSES } from '@streamhub/shared';
import { z } from 'zod';
import { catalogueVideoDtoSchema, objectIdSchema, paginationQuerySchema } from './catalog.ts';

/**
 * Courses (ADR-049): a subject at a level, taught by one or more teachers,
 * with enrolled students and an ordered list of lessons (videos). Students
 * only ever see the courses they are enrolled in.
 */
export const COURSE_LEVELS = ['HIGHER', 'ORDINARY'] as const;
export const COURSE_STATUSES = ['ACTIVE', 'ARCHIVED'] as const;
/** How the signed-in user relates to a course, from their point of view. */
export const COURSE_ACCESS = ['STUDENT', 'TEACHER', 'ADMIN'] as const;

const courseTitleSchema = z
  .string()
  .trim()
  .min(3)
  .max(120)
  .meta({ example: 'Leaving Cert Biology (Higher)' });
const courseDescriptionSchema = z.string().trim().max(2000);

export const createCourseBodySchema = z.strictObject({
  title: courseTitleSchema,
  description: courseDescriptionSchema.default(''),
  /** The subject: one of the categories. */
  subjectId: objectIdSchema.nullable().default(null),
  level: z.enum(COURSE_LEVELS).nullable().default(null),
});

export const updateCourseBodySchema = z
  .strictObject({
    title: courseTitleSchema.optional(),
    description: courseDescriptionSchema.optional(),
    subjectId: objectIdSchema.nullable().optional(),
    level: z.enum(COURSE_LEVELS).nullable().optional(),
    status: z.enum(COURSE_STATUSES).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'nothing to update');

const uniqueIds = (max: number) =>
  z
    .array(objectIdSchema)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, 'must not repeat an id');

/** Replaces the course's teachers (an empty list leaves it to administrators). */
export const setCourseTeachersBodySchema = z.strictObject({ teacherIds: uniqueIds(10) });

export const enrolStudentsBodySchema = z.strictObject({
  userIds: uniqueIds(200).refine((ids) => ids.length > 0, 'at least one student'),
});

export const enrolmentParamsSchema = z.strictObject({ id: objectIdSchema, userId: objectIdSchema });

export const createLessonBodySchema = z.strictObject({
  title: z.string().trim().min(1).max(120).meta({ example: 'Cell structure, part 1' }),
  description: z.string().trim().max(5000).default(''),
});

/** Every lesson of the course, in the new order. */
export const reorderLessonsBodySchema = z.strictObject({
  videoIds: uniqueIds(500).refine((ids) => ids.length > 0, 'at least one lesson'),
});

export const coursesQuerySchema = paginationQuerySchema.extend({
  status: z.enum(COURSE_STATUSES).optional(),
});

// Responses

const personRefSchema = z.object({ id: z.string(), displayName: z.string() });

export const courseDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  subject: z.object({ id: z.string(), name: z.string(), slug: z.string() }).nullable(),
  level: z.enum(COURSE_LEVELS).nullable(),
  status: z.enum(COURSE_STATUSES),
  teachers: z.array(personRefSchema),
  /** Lessons the user can see: published ones for students, all for teachers. */
  lessonCount: z.number().int(),
  access: z.enum(COURSE_ACCESS),
  createdAt: z.string(),
});

export const lessonDtoSchema = catalogueVideoDtoSchema.extend({
  position: z.number().int(),
  /** Only for the course's teachers and administrators. */
  publicationStatus: z.enum(PUBLICATION_STATUSES).optional(),
  processingStatus: z.enum(PROCESSING_STATUSES).optional(),
});

export const courseDetailDtoSchema = courseDtoSchema.extend({
  lessons: z.array(lessonDtoSchema),
  /**
   * The teachers' school addresses, so an enrolled student can write to them
   * directly (ADR-053). Only in the course detail, which only people with
   * access to the course can open.
   */
  teacherContacts: z.array(personRefSchema.extend({ email: z.string() })),
});

export const enrolmentDtoSchema = z.object({
  userId: z.string(),
  email: z.string(),
  displayName: z.string(),
  status: z.string(),
  enrolledAt: z.string(),
});

export type CreateCourseBody = z.infer<typeof createCourseBodySchema>;
export type UpdateCourseBody = z.infer<typeof updateCourseBodySchema>;
export type SetCourseTeachersBody = z.infer<typeof setCourseTeachersBodySchema>;
export type EnrolStudentsBody = z.infer<typeof enrolStudentsBodySchema>;
export type CreateLessonBody = z.infer<typeof createLessonBodySchema>;
export type ReorderLessonsBody = z.infer<typeof reorderLessonsBodySchema>;
export type CoursesQuery = z.infer<typeof coursesQuerySchema>;
export type CourseDto = z.infer<typeof courseDtoSchema>;
export type LessonDto = z.infer<typeof lessonDtoSchema>;
export type CourseDetailDto = z.infer<typeof courseDetailDtoSchema>;
export type EnrolmentDto = z.infer<typeof enrolmentDtoSchema>;
