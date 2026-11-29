import { COURSE_LEVELS, COURSE_STATUSES } from '@streamhub/contracts';
import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';

/**
 * courses collection (ADR-049). A course belongs to a subject (a category),
 * optionally at a level, and is taught by up to 10 teachers. Lessons are
 * videos that point to the course (videos.courseId, in videos.position order);
 * enrolments live in their own collection, so a course with hundreds of
 * students stays a small document.
 */
const courseSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 2000 },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Category', default: null },
    level: { type: String, enum: [...COURSE_LEVELS, null], default: null },
    teacherIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    status: { type: String, enum: COURSE_STATUSES, required: true, default: 'ACTIVE' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false, strict: 'throw', collection: 'courses' },
);

// "Courses I teach" (multikey).
courseSchema.index({ teacherIds: 1, status: 1 });
courseSchema.index({ status: 1, createdAt: -1 });

export type Course = InferSchemaType<typeof courseSchema>;
export type LeanCourse = Course & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export const CourseModel: Model<Course> =
  (mongoose.models.Course as Model<Course> | undefined) ??
  mongoose.model<Course>('Course', courseSchema);
