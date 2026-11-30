import { PACK_STATUSES } from '@streamhub/contracts';
import mongoose, { Schema, type Model, type Types } from 'mongoose';

/**
 * packs collection: a named set of courses a student can ask for in one go
 * when signing up (ADR-053). Managed by administrators. Approving a sign-up
 * enrols the student in the pack's courses as they are at that moment.
 */
export type Pack = {
  _id: Types.ObjectId;
  title: string;
  description: string;
  courseIds: Types.ObjectId[];
  status: (typeof PACK_STATUSES)[number];
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

const packSchema = new Schema<Pack>(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', trim: true, maxlength: 2000 },
    courseIds: [{ type: Schema.Types.ObjectId, ref: 'Course', required: true }],
    status: { type: String, enum: PACK_STATUSES, required: true, default: 'ACTIVE' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false, strict: 'throw', collection: 'packs' },
);

packSchema.index({ status: 1, title: 1 });

export const PackModel: Model<Pack> =
  (mongoose.models.Pack as Model<Pack> | undefined) ?? mongoose.model<Pack>('Pack', packSchema);
