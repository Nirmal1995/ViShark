import mongoose, { Schema, type Model, type Types } from 'mongoose';

/** enrolments collection: one document per student per course (ADR-049). */
export type Enrolment = {
  _id: Types.ObjectId;
  courseId: Types.ObjectId;
  userId: Types.ObjectId;
  enrolledBy: Types.ObjectId;
  createdAt: Date;
};

const enrolmentSchema = new Schema<Enrolment>(
  {
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    enrolledBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
    strict: 'throw',
    collection: 'enrolments',
  },
);

// Enrolling twice is a no-op, never a duplicate; also "students of a course".
enrolmentSchema.index({ courseId: 1, userId: 1 }, { unique: true });
// "My courses".
enrolmentSchema.index({ userId: 1 });

export const EnrolmentModel: Model<Enrolment> =
  (mongoose.models.Enrolment as Model<Enrolment> | undefined) ??
  mongoose.model<Enrolment>('Enrolment', enrolmentSchema);
