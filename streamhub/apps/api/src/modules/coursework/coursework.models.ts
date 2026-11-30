import { ASSIGNMENT_STATUSES, COURSEWORK_CONTENT_TYPES } from '@streamhub/contracts';
import mongoose, { Schema, type Model, type Types } from 'mongoose';

/**
 * Coursework (Phase 7b, ADR-054): assignments, the files attached to them
 * and to submissions, and the submissions with their grades.
 */

export type Assignment = {
  _id: Types.ObjectId;
  courseId: Types.ObjectId;
  title: string;
  instructions: string;
  dueAt: Date;
  maxMark: number;
  status: (typeof ASSIGNMENT_STATUSES)[number];
  attachmentIds: Types.ObjectId[];
  createdBy: Types.ObjectId;
  /** Set the first time it is published; the "new assignment" email goes out once. */
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const assignmentSchema = new Schema<Assignment>(
  {
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    instructions: { type: String, default: '', maxlength: 10_000 },
    dueAt: { type: Date, required: true },
    maxMark: { type: Number, required: true, min: 1, max: 1000 },
    status: { type: String, enum: ASSIGNMENT_STATUSES, required: true, default: 'DRAFT' },
    attachmentIds: [{ type: Schema.Types.ObjectId, ref: 'CourseworkFile' }],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    publishedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false, strict: 'throw', collection: 'assignments' },
);
assignmentSchema.index({ courseId: 1, dueAt: 1 });

/**
 * A file in the uploads bucket under coursework/. PENDING from the moment an
 * upload URL is handed out until it is attached (and checked); pending
 * records expire after a day.
 */
export type CourseworkFile = {
  _id: Types.ObjectId;
  key: string;
  ownerId: Types.ObjectId;
  courseId: Types.ObjectId;
  assignmentId: Types.ObjectId;
  purpose: 'ASSIGNMENT' | 'SUBMISSION';
  fileName: string;
  contentType: (typeof COURSEWORK_CONTENT_TYPES)[number];
  sizeBytes: number;
  status: 'PENDING' | 'ATTACHED';
  expiresAt: Date | null;
  createdAt: Date;
};

const courseworkFileSchema = new Schema<CourseworkFile>(
  {
    key: { type: String, required: true, unique: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    assignmentId: { type: Schema.Types.ObjectId, ref: 'Assignment', required: true },
    purpose: { type: String, enum: ['ASSIGNMENT', 'SUBMISSION'], required: true },
    fileName: { type: String, required: true, maxlength: 200 },
    contentType: { type: String, enum: COURSEWORK_CONTENT_TYPES, required: true },
    sizeBytes: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['PENDING', 'ATTACHED'], required: true, default: 'PENDING' },
    expiresAt: { type: Date, default: null },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    strict: 'throw',
    collection: 'courseworkFiles',
  },
);
// Pending records disappear after expiresAt; attached files have none.
courseworkFileSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
courseworkFileSchema.index({ assignmentId: 1, ownerId: 1 });

export type Submission = {
  _id: Types.ObjectId;
  assignmentId: Types.ObjectId;
  courseId: Types.ObjectId;
  studentId: Types.ObjectId;
  fileIds: Types.ObjectId[];
  comment: string;
  submittedAt: Date;
  mark: number | null;
  feedback: string | null;
  gradedBy: Types.ObjectId | null;
  gradedAt: Date | null;
};

const submissionSchema = new Schema<Submission>(
  {
    assignmentId: { type: Schema.Types.ObjectId, ref: 'Assignment', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    fileIds: [{ type: Schema.Types.ObjectId, ref: 'CourseworkFile' }],
    comment: { type: String, default: '', maxlength: 2000 },
    submittedAt: { type: Date, required: true },
    mark: { type: Number, default: null },
    feedback: { type: String, default: null, maxlength: 5000 },
    gradedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    gradedAt: { type: Date, default: null },
  },
  { timestamps: false, versionKey: false, strict: 'throw', collection: 'submissions' },
);
// One submission per student and assignment; resubmitting replaces it.
submissionSchema.index({ assignmentId: 1, studentId: 1 }, { unique: true });
submissionSchema.index({ studentId: 1 });

export const AssignmentModel: Model<Assignment> =
  (mongoose.models.Assignment as Model<Assignment> | undefined) ??
  mongoose.model<Assignment>('Assignment', assignmentSchema);
export const CourseworkFileModel: Model<CourseworkFile> =
  (mongoose.models.CourseworkFile as Model<CourseworkFile> | undefined) ??
  mongoose.model<CourseworkFile>('CourseworkFile', courseworkFileSchema);
export const SubmissionModel: Model<Submission> =
  (mongoose.models.Submission as Model<Submission> | undefined) ??
  mongoose.model<Submission>('Submission', submissionSchema);
