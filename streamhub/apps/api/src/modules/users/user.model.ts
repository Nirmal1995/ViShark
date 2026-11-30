import { USER_STATUSES } from '@streamhub/contracts';
import { ROLES, type Role } from '@streamhub/shared';
import mongoose, { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';

/**
 * INVITED: created by an administrator; becomes ACTIVE when the person sets a
 * password (ADR-049). PENDING: a student sign-up waiting for a reviewer (ADR-053).
 */
export { USER_STATUSES };
export type UserStatus = (typeof USER_STATUSES)[number];

/**
 * users collection. Email is stored normalised (trimmed, lowercase) and is
 * unique. passwordHash is excluded from queries by default (select: false),
 * so it can only leave the database when a query explicitly asks for it.
 */
const userSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    /**
     * Where account emails go when it is not the login address: staff sign in
     * with the school's address and get their links at a personal one (ADR-053).
     */
    contactEmail: { type: String, default: null, lowercase: true, trim: true, maxlength: 254 },
    /** Null only while an invitation is pending: such an account cannot sign in. */
    passwordHash: { type: String, default: null, select: false },
    displayName: { type: String, required: true, trim: true, maxlength: 60 },
    role: { type: String, enum: ROLES, required: true, default: 'STUDENT' },
    status: { type: String, enum: USER_STATUSES, required: true, default: 'ACTIVE' },
    emailVerifiedAt: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    /**
     * Two-factor authentication (TOTP). Everything secret is excluded from
     * queries by default and the seeds are encrypted (secret-box.ts).
     */
    mfa: {
      enabledAt: { type: Date, default: null },
      /** Encrypted seed of the active authenticator. */
      secret: { type: String, default: null, select: false },
      /** Encrypted seed during enrolment, until the first code confirms it. */
      pendingSecret: { type: String, default: null, select: false },
      pendingCreatedAt: { type: Date, default: null, select: false },
      /** Highest time step accepted so far: a code is never accepted twice. */
      lastUsedStep: { type: Number, default: 0, select: false },
      /** SHA-256 hashes of unused recovery codes. */
      recoveryCodeHashes: { type: [String], default: [], select: false },
    },
  },
  {
    timestamps: true,
    strict: 'throw',
    collection: 'users',
  },
);

export type UserDocument = InferSchemaType<typeof userSchema> & {
  _id: Types.ObjectId;
  role: Role;
  status: UserStatus;
};

export const UserModel: Model<UserDocument> =
  (mongoose.models.User as Model<UserDocument> | undefined) ??
  mongoose.model<UserDocument>('User', userSchema);

/** The address account emails go to: the contact address if there is one, else the login. */
export function inboxOf(user: { email: string; contactEmail?: string | null }): string {
  return user.contactEmail ?? user.email;
}
