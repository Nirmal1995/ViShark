import { REGISTRATION_KINDS, REGISTRATION_STATUSES } from '@streamhub/contracts';
import mongoose, { Schema, type Model, type Types } from 'mongoose';

/**
 * registrations collection: sign-up requests and their review (ADR-053).
 *
 * STUDENT: written with the PENDING account at sign-up; userId points at it.
 * TEACHER: an application from the public form; email is the applicant's
 * personal address, and userId is set when an admin approves and invites.
 * The record stays after review as the history of who decided what.
 */
export type Registration = {
  _id: Types.ObjectId;
  kind: (typeof REGISTRATION_KINDS)[number];
  status: (typeof REGISTRATION_STATUSES)[number];
  userId: Types.ObjectId | null;
  name: string;
  email: string;
  courseIds: Types.ObjectId[];
  packId: Types.ObjectId | null;
  subjects: string;
  message: string;
  reviewedBy: Types.ObjectId | null;
  reviewedAt: Date | null;
  reason: string;
  createdAt: Date;
  updatedAt: Date;
};

const registrationSchema = new Schema<Registration>(
  {
    kind: { type: String, enum: REGISTRATION_KINDS, required: true },
    status: { type: String, enum: REGISTRATION_STATUSES, required: true, default: 'PENDING' },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    courseIds: [{ type: Schema.Types.ObjectId, ref: 'Course' }],
    packId: { type: Schema.Types.ObjectId, ref: 'Pack', default: null },
    subjects: { type: String, default: '', maxlength: 500 },
    message: { type: String, default: '', maxlength: 2000 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reason: { type: String, default: '', maxlength: 500 },
  },
  { timestamps: true, versionKey: false, strict: 'throw', collection: 'registrations' },
);

// The review queues, oldest first.
registrationSchema.index({ kind: 1, status: 1, createdAt: 1 });
// One open request per address and kind: a second application while the
// first is pending is ignored (and answered exactly like a new one).
registrationSchema.index(
  { kind: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'PENDING' } },
);
registrationSchema.index({ userId: 1 });

export const RegistrationModel: Model<Registration> =
  (mongoose.models.Registration as Model<Registration> | undefined) ??
  mongoose.model<Registration>('Registration', registrationSchema);
