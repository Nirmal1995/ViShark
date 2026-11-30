import { ensureSessionIndexes } from '../modules/auth/sessions.service.ts';
import {
  EmailVerificationTokenModel,
  InvitationTokenModel,
  PasswordResetTokenModel,
} from '../modules/auth/tokens.ts';
import { AuditLogModel } from '../modules/audit/audit.model.ts';
import { CategoryModel } from '../modules/categories/category.model.ts';
import { CourseModel } from '../modules/courses/course.model.ts';
import { EnrolmentModel } from '../modules/courses/enrolment.model.ts';
import { PackModel } from '../modules/courses/pack.model.ts';
import {
  AssignmentModel,
  CourseworkFileModel,
  SubmissionModel,
} from '../modules/coursework/coursework.models.ts';
import { RegistrationModel } from '../modules/registrations/registration.model.ts';
import { UserModel } from '../modules/users/user.model.ts';
import { VideoModel } from '../modules/videos/video.model.ts';

/**
 * Creates every index the application relies on (unique email, TTL indexes
 * for tokens, session lookups). Run automatically outside production; in
 * production it runs as a controlled migration step before deploying.
 */
export async function ensureIndexes(): Promise<void> {
  await Promise.all([
    UserModel.createIndexes(),
    EmailVerificationTokenModel.createIndexes(),
    PasswordResetTokenModel.createIndexes(),
    InvitationTokenModel.createIndexes(),
    ensureSessionIndexes(),
    CategoryModel.createIndexes(),
    VideoModel.createIndexes(),
    CourseModel.createIndexes(),
    EnrolmentModel.createIndexes(),
    PackModel.createIndexes(),
    AssignmentModel.createIndexes(),
    CourseworkFileModel.createIndexes(),
    SubmissionModel.createIndexes(),
    RegistrationModel.createIndexes(),
    AuditLogModel.createIndexes(),
  ]);
}
