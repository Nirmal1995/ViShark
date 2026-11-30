import { z } from 'zod';
import { objectIdSchema } from './catalog.ts';

/**
 * Assignments, submissions and grading (Phase 7b, ADR-054).
 *
 * Files (the teacher's attachments and the students' work) go straight to S3
 * with a pre-signed PUT, then are attached by id. The API checks each file's
 * size and first bytes against the declared type before accepting it.
 */
export const COURSEWORK_FILE_TYPES = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'text/plain': 'Text',
  'image/png': 'PNG image',
  'image/jpeg': 'JPEG image',
  'application/zip': 'ZIP archive',
} as const;
export type CourseworkContentType = keyof typeof COURSEWORK_FILE_TYPES;
export const COURSEWORK_CONTENT_TYPES = Object.keys(COURSEWORK_FILE_TYPES) as [
  CourseworkContentType,
  ...CourseworkContentType[],
];

export const COURSEWORK_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const COURSEWORK_MAX_FILES = 5;

export const ASSIGNMENT_STATUSES = ['DRAFT', 'PUBLISHED', 'CLOSED'] as const;

const titleSchema = z.string().trim().min(3).max(150);
const instructionsSchema = z.string().trim().max(10_000);
const dueAtSchema = z.iso.datetime({ offset: true });
const maxMarkSchema = z.number().int().min(1).max(1000);

export const createAssignmentBodySchema = z.strictObject({
  title: titleSchema,
  instructions: instructionsSchema.default(''),
  dueAt: dueAtSchema,
  maxMark: maxMarkSchema.default(100),
});

/** Publishing emails the enrolled students once; closing stops new submissions. */
export const updateAssignmentBodySchema = z
  .strictObject({
    title: titleSchema.optional(),
    instructions: instructionsSchema.optional(),
    dueAt: dueAtSchema.optional(),
    maxMark: maxMarkSchema.optional(),
    status: z.enum(ASSIGNMENT_STATUSES).optional(),
    attachmentIds: z.array(objectIdSchema).max(COURSEWORK_MAX_FILES).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'nothing to update');

export const startFileUploadBodySchema = z.strictObject({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine(
      (name) => ![...name].some((ch) => ch < ' ' || ch === '/' || ch === '\\'),
      'no path or control characters',
    ),
  contentType: z.enum(COURSEWORK_CONTENT_TYPES),
  sizeBytes: z.number().int().min(1).max(COURSEWORK_MAX_FILE_BYTES),
});

export const submitBodySchema = z.strictObject({
  fileIds: z.array(objectIdSchema).min(1).max(COURSEWORK_MAX_FILES),
  comment: z.string().trim().max(2000).default(''),
});

export const gradeBodySchema = z.strictObject({
  mark: z.number().min(0).max(1000),
  feedback: z.string().trim().max(5000).default(''),
});

export const courseworkFileDtoSchema = z.object({
  id: objectIdSchema,
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
});

export const fileUploadDtoSchema = z.object({
  file: courseworkFileDtoSchema,
  /** PUT the file here with exactly these headers. */
  uploadUrl: z.string(),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.string(),
});

export const SUBMISSION_STATES = ['MISSING', 'SUBMITTED', 'LATE', 'GRADED'] as const;

export const submissionDtoSchema = z.object({
  id: objectIdSchema,
  state: z.enum(SUBMISSION_STATES),
  submittedAt: z.string(),
  late: z.boolean(),
  comment: z.string(),
  files: z.array(courseworkFileDtoSchema),
  mark: z.number().nullable(),
  feedback: z.string().nullable(),
  gradedAt: z.string().nullable(),
});

export const assignmentDtoSchema = z.object({
  id: objectIdSchema,
  courseId: objectIdSchema,
  title: z.string(),
  instructions: z.string(),
  dueAt: z.string(),
  maxMark: z.number(),
  status: z.enum(ASSIGNMENT_STATUSES),
  attachments: z.array(courseworkFileDtoSchema),
  /** Managers: how many students handed in and how many are graded. */
  counts: z.object({ students: z.number(), submitted: z.number(), graded: z.number() }).nullable(),
  /** Students: their own submission, if any. */
  mySubmission: submissionDtoSchema.nullable(),
  canManage: z.boolean(),
  createdAt: z.string(),
});

/** One row per enrolled student, including those who have not handed in. */
export const submissionRowDtoSchema = z.object({
  student: z.object({ id: objectIdSchema, displayName: z.string(), email: z.string() }),
  state: z.enum(SUBMISSION_STATES),
  submission: submissionDtoSchema.nullable(),
});

/** The home page's week (ADR-055): assignments due in a window, across the viewer's courses. */
export const agendaQuerySchema = z.strictObject({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});

export const agendaItemDtoSchema = z.object({
  assignmentId: objectIdSchema,
  courseId: objectIdSchema,
  courseTitle: z.string(),
  title: z.string(),
  dueAt: z.string(),
  status: z.enum(ASSIGNMENT_STATUSES),
  /** Students: where their own work stands. Null for the course's teachers. */
  state: z.enum(SUBMISSION_STATES).nullable(),
  /** Teachers: work handed in and not yet graded. Null for students. */
  toGrade: z.number().nullable(),
});

export const downloadDtoSchema = z.object({ url: z.string(), expiresAt: z.string() });

export type CreateAssignmentBody = z.infer<typeof createAssignmentBodySchema>;
export type UpdateAssignmentBody = z.infer<typeof updateAssignmentBodySchema>;
export type StartFileUploadBody = z.infer<typeof startFileUploadBodySchema>;
export type SubmitBody = z.infer<typeof submitBodySchema>;
export type GradeBody = z.infer<typeof gradeBodySchema>;
export type CourseworkFileDto = z.infer<typeof courseworkFileDtoSchema>;
export type FileUploadDto = z.infer<typeof fileUploadDtoSchema>;
export type SubmissionDto = z.infer<typeof submissionDtoSchema>;
export type AssignmentDto = z.infer<typeof assignmentDtoSchema>;
export type SubmissionRowDto = z.infer<typeof submissionRowDtoSchema>;
export type DownloadDto = z.infer<typeof downloadDtoSchema>;
export type AgendaQuery = z.infer<typeof agendaQuerySchema>;
export type AgendaItemDto = z.infer<typeof agendaItemDtoSchema>;
