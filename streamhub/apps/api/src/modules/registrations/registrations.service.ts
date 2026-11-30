import type {
  ApproveRegistrationBody,
  PackDto,
  PublicCatalogueDto,
  RegistrationDto,
  RegistrationsQuery,
  TeacherApplicationBody,
} from '@streamhub/contracts';
import { can } from '@streamhub/shared';
import mongoose, { Types } from 'mongoose';
import type { Logger } from 'pino';
import { AppError, forbidden, invalidField, notFound } from '../../common/errors.ts';
import { pageMeta, skipFor } from '../../common/pagination.ts';
import { assertAddressFitsRole } from '../../common/staff-domain.ts';
import { sendInBackground, type Mailer, type MailMessage } from '../../infrastructure/mailer.ts';
import type { AuthenticatedUser } from '../../middleware/authenticate.ts';
import {
  signupApprovedEmail,
  signupRejectedEmail,
  teacherApplicationReceivedEmail,
  teacherApplicationRejectedEmail,
} from '../auth/emails.ts';
import type { InvitationService } from '../auth/invitations.service.ts';
import { CategoryModel } from '../categories/category.model.ts';
import { CourseModel } from '../courses/course.model.ts';
import { EnrolmentModel } from '../courses/enrolment.model.ts';
import { PackModel, type Pack } from '../courses/pack.model.ts';
import { UserModel, inboxOf, type UserDocument } from '../users/user.model.ts';
import { RegistrationModel, type Registration } from './registration.model.ts';

export type RegistrationService = ReturnType<typeof createRegistrationService>;

const idsIn = (values: readonly unknown[]) => mongoose.trusted({ $in: values }) as never;

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

const alreadyReviewed = () =>
  new AppError(409, 'ALREADY_REVIEWED', 'This request has already been reviewed');

/** Packs as the public sees them: active, and only their active courses. */
async function packDtos(packs: Pack[], activeOnly: boolean): Promise<PackDto[]> {
  const courseIds = [...new Set(packs.flatMap((p) => p.courseIds.map(String)))];
  const courses = courseIds.length
    ? await CourseModel.find({
        _id: idsIn(courseIds),
        ...(activeOnly ? { status: 'ACTIVE' } : {}),
      })
        .select('title')
        .lean()
    : [];
  const titleOf = new Map(courses.map((c) => [c._id.toString(), c.title]));
  return packs
    .map((pack) => ({
      id: pack._id.toString(),
      title: pack.title,
      description: pack.description,
      status: pack.status,
      courses: pack.courseIds
        .filter((id) => titleOf.has(id.toString()))
        .map((id) => ({ id: id.toString(), title: titleOf.get(id.toString())! })),
    }))
    .filter((pack) => !activeOnly || pack.courses.length > 0);
}

/**
 * Sign-up review (ADR-053). Students sign up through POST /auth/register
 * (auth.service), which calls recordStudentSignup; teachers apply here.
 * Supervisors and admins review students; only admins review teachers,
 * because approving one creates a staff account.
 */
export function createRegistrationService(deps: {
  invitations: InvitationService;
  mailer: Mailer;
  logger: Logger;
  settings: { webOrigin: string; staffDomain?: string | undefined };
}) {
  const { settings } = deps;
  const log = deps.logger.child({ component: 'registrations' });
  const send = (message: MailMessage, event: string) =>
    sendInBackground(deps.mailer, message, log, event);

  /** Claims a pending request for one reviewer: of two concurrent reviews, one wins. */
  async function claim(
    id: string,
    reviewer: AuthenticatedUser,
    status: 'APPROVED' | 'REJECTED',
    reason = '',
  ): Promise<Registration> {
    const claimed = await RegistrationModel.findOneAndUpdate(
      { _id: id, status: 'PENDING' },
      { $set: { status, reviewedBy: reviewer._id, reviewedAt: new Date(), reason } },
      { returnDocument: 'after' },
    ).lean<Registration>();
    if (claimed) return claimed;
    if (await RegistrationModel.exists({ _id: id })) throw alreadyReviewed();
    throw notFound();
  }

  /** Puts a claimed request back in the queue when finishing the review failed. */
  async function release(id: Types.ObjectId): Promise<void> {
    await RegistrationModel.updateOne(
      { _id: id },
      { $set: { status: 'PENDING', reviewedBy: null, reviewedAt: null, reason: '' } },
    );
  }

  function assertMayReview(reviewer: AuthenticatedUser, kind: Registration['kind']): void {
    const permission = kind === 'TEACHER' ? 'user:manage' : 'registration:review';
    if (!can(reviewer.role, permission)) {
      throw forbidden('You do not have permission to review these requests');
    }
  }

  async function loadForReview(reviewer: AuthenticatedUser, id: string): Promise<Registration> {
    const registration = await RegistrationModel.findById(id).lean<Registration>();
    if (!registration) throw notFound();
    assertMayReview(reviewer, registration.kind);
    if (registration.status !== 'PENDING') throw alreadyReviewed();
    return registration;
  }

  return {
    /**
     * Checks what a sign-up asks for before anything is written: at least one
     * course or a pack, all of them existing and active.
     */
    async assertRequestable(courseIds: string[], packId: string | undefined): Promise<void> {
      if (courseIds.length === 0 && !packId) {
        throw invalidField('courseIds', 'choose a pack or at least one course');
      }
      const unique = [...new Set(courseIds)];
      if (
        unique.length &&
        (await CourseModel.countDocuments({ _id: idsIn(unique), status: 'ACTIVE' })) !==
          unique.length
      ) {
        throw invalidField('courseIds', 'one or more courses are not available');
      }
      if (packId && !(await PackModel.exists({ _id: packId, status: 'ACTIVE' }))) {
        throw invalidField('packId', 'this pack is not available');
      }
    },

    async recordStudentSignup(
      user: Pick<UserDocument, '_id' | 'email' | 'displayName'>,
      courseIds: string[],
      packId: string | undefined,
    ): Promise<void> {
      await RegistrationModel.create({
        kind: 'STUDENT',
        userId: user._id,
        name: user.displayName,
        email: user.email,
        courseIds: [...new Set(courseIds)].map((id) => new Types.ObjectId(id)),
        packId: packId ? new Types.ObjectId(packId) : null,
      });
      log.info(
        { event: 'registration.student.created', userId: user._id.toString() },
        'student sign-up waiting for review',
      );
    },

    /**
     * Public teacher application. A second application from the same address
     * while one is pending is ignored, and answered exactly like a new one.
     */
    async applyAsTeacher(input: TeacherApplicationBody): Promise<void> {
      try {
        const application = await RegistrationModel.create({
          kind: 'TEACHER',
          name: input.name,
          email: input.email,
          subjects: input.subjects,
          message: input.message,
        });
        log.info(
          { event: 'registration.teacher.created', registrationId: application._id.toString() },
          'teacher application received',
        );
        send(
          teacherApplicationReceivedEmail(input.email, input.name),
          'registration.email.teacher_received',
        );
      } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
        log.info({ event: 'registration.teacher.duplicate' }, 'application already pending');
      }
    },

    async list(reviewer: AuthenticatedUser, query: RegistrationsQuery) {
      assertMayReview(reviewer, query.kind);
      const filter = { kind: query.kind, status: query.status };
      const [items, total] = await Promise.all([
        RegistrationModel.find(filter)
          .sort(query.status === 'PENDING' ? { createdAt: 1, _id: 1 } : { reviewedAt: -1, _id: -1 })
          .skip(skipFor(query))
          .limit(query.pageSize)
          .lean<Registration[]>(),
        RegistrationModel.countDocuments(filter),
      ]);
      const courseIds = [...new Set(items.flatMap((r) => r.courseIds.map(String)))];
      const packIds = [...new Set(items.map((r) => r.packId?.toString()).filter(Boolean))];
      const userIds = [
        ...new Set(
          items.flatMap((r) => [r.userId?.toString(), r.reviewedBy?.toString()]).filter(Boolean),
        ),
      ];
      const [courses, packs, users] = await Promise.all([
        courseIds.length
          ? CourseModel.find({ _id: idsIn(courseIds) })
              .select('title')
              .lean()
          : [],
        packIds.length
          ? PackModel.find({ _id: idsIn(packIds) })
              .select('title')
              .lean()
          : [],
        userIds.length
          ? UserModel.find({ _id: idsIn(userIds) })
              .select('displayName emailVerifiedAt')
              .lean()
          : [],
      ]);
      const courseTitle = new Map(courses.map((c) => [c._id.toString(), c.title]));
      const packTitle = new Map(packs.map((p) => [p._id.toString(), p.title]));
      const userById = new Map(users.map((u) => [u._id.toString(), u]));
      const dtos: RegistrationDto[] = items.map((r) => {
        const reviewer = r.reviewedBy ? userById.get(r.reviewedBy.toString()) : undefined;
        const applicant = r.userId ? userById.get(r.userId.toString()) : undefined;
        return {
          id: r._id.toString(),
          kind: r.kind,
          status: r.status,
          name: r.name,
          email: r.email,
          emailVerified: r.kind === 'TEACHER' || Boolean(applicant?.emailVerifiedAt),
          courses: r.courseIds
            .filter((id) => courseTitle.has(id.toString()))
            .map((id) => ({ id: id.toString(), title: courseTitle.get(id.toString())! })),
          pack:
            r.packId && packTitle.has(r.packId.toString())
              ? { id: r.packId.toString(), title: packTitle.get(r.packId.toString())! }
              : null,
          subjects: r.subjects,
          message: r.message,
          createdAt: r.createdAt.toISOString(),
          reviewedAt: r.reviewedAt?.toISOString() ?? null,
          reviewedBy: reviewer
            ? { id: reviewer._id.toString(), displayName: reviewer.displayName }
            : null,
          reason: r.reason,
        };
      });
      return { items: dtos, meta: pageMeta(query, total) };
    },

    /**
     * Students: activates the account and enrols them in what they asked for
     * (a pack's courses as they are now). Needs a confirmed email address.
     * Teachers: creates the school account and sends the activation link to
     * the personal address they applied with.
     */
    async approve(
      reviewer: AuthenticatedUser,
      id: string,
      body: ApproveRegistrationBody,
    ): Promise<{ kind: Registration['kind']; userId: Types.ObjectId }> {
      const pending = await loadForReview(reviewer, id);

      if (pending.kind === 'TEACHER') {
        if (!body.loginEmail) {
          throw invalidField('loginEmail', 'the school address the teacher will sign in with');
        }
        assertAddressFitsRole('TEACHER', body.loginEmail, settings.staffDomain, 'loginEmail');
        const registration = await claim(id, reviewer, 'APPROVED');
        try {
          const user = await deps.invitations.invite({
            email: body.loginEmail,
            displayName: registration.name,
            role: 'TEACHER',
            contactEmail: registration.email,
          });
          await RegistrationModel.updateOne(
            { _id: registration._id },
            { $set: { userId: user._id } },
          );
          return { kind: 'TEACHER', userId: user._id };
        } catch (err) {
          await release(registration._id);
          throw err;
        }
      }

      const user = pending.userId ? await UserModel.findById(pending.userId).exec() : null;
      if (!user || user.status !== 'PENDING') {
        throw new AppError(
          409,
          'ACCOUNT_NOT_PENDING',
          'This account is no longer waiting for review',
        );
      }
      if (!user.emailVerifiedAt) {
        throw new AppError(
          409,
          'EMAIL_NOT_VERIFIED',
          'The student has not confirmed their email address yet',
        );
      }
      const registration = await claim(id, reviewer, 'APPROVED');
      try {
        const pack = registration.packId
          ? await PackModel.findById(registration.packId).lean<Pack>()
          : null;
        const wanted = [
          ...new Set([...registration.courseIds, ...(pack?.courseIds ?? [])].map(String)),
        ];
        const courses = wanted.length
          ? await CourseModel.find({ _id: idsIn(wanted), status: 'ACTIVE' })
              .select('title')
              .lean()
          : [];
        if (courses.length) {
          await EnrolmentModel.bulkWrite(
            courses.map((course) => ({
              updateOne: {
                filter: { courseId: course._id, userId: user._id },
                update: { $setOnInsert: { enrolledBy: reviewer._id } },
                upsert: true,
              },
            })),
            { ordered: false },
          );
        }
        await UserModel.updateOne(
          { _id: user._id, status: 'PENDING' },
          { $set: { status: 'ACTIVE' } },
        );
        log.info(
          {
            event: 'registration.student.approved',
            userId: user._id.toString(),
            courses: courses.length,
          },
          'student sign-up approved',
        );
        send(
          signupApprovedEmail(
            inboxOf(user),
            user.displayName,
            settings.webOrigin,
            courses.map((c) => c.title),
          ),
          'registration.email.approved',
        );
        return { kind: 'STUDENT', userId: user._id };
      } catch (err) {
        await release(registration._id);
        throw err;
      }
    },

    /**
     * Students: the pending account is deleted (it never became active, and
     * keeping it would block a fresh sign-up with the same address). The
     * request itself stays as the record of the decision.
     */
    async reject(
      reviewer: AuthenticatedUser,
      id: string,
      reason: string,
    ): Promise<{ kind: Registration['kind'] }> {
      await loadForReview(reviewer, id);
      const registration = await claim(id, reviewer, 'REJECTED', reason);
      if (registration.kind === 'STUDENT' && registration.userId) {
        const removed = await UserModel.findOneAndDelete({
          _id: registration.userId,
          status: 'PENDING',
        }).lean<UserDocument>();
        if (removed) {
          send(
            signupRejectedEmail(inboxOf(removed), removed.displayName, reason),
            'registration.email.rejected',
          );
        }
      } else if (registration.kind === 'TEACHER') {
        send(
          teacherApplicationRejectedEmail(registration.email, registration.name, reason),
          'registration.email.teacher_rejected',
        );
      }
      log.info(
        { event: 'registration.rejected', registrationId: id, kind: registration.kind },
        'request rejected',
      );
      return { kind: registration.kind };
    },

    /** Signed-out catalogue for the sign-up page: active courses and packs. */
    async publicCatalogue(): Promise<PublicCatalogueDto> {
      const [courses, packs] = await Promise.all([
        CourseModel.find({ status: 'ACTIVE' }).sort({ title: 1, _id: 1 }).limit(500).lean(),
        PackModel.find({ status: 'ACTIVE' }).sort({ title: 1, _id: 1 }).limit(100).lean<Pack[]>(),
      ]);
      const teacherIds = [...new Set(courses.flatMap((c) => c.teacherIds.map(String)))];
      const subjectIds = [
        ...new Set(courses.map((c) => c.subjectId?.toString()).filter(Boolean) as string[]),
      ];
      const [teachers, subjects] = await Promise.all([
        teacherIds.length
          ? UserModel.find({ _id: idsIn(teacherIds), status: 'ACTIVE' })
              .select('displayName')
              .lean()
          : [],
        subjectIds.length
          ? CategoryModel.find({ _id: idsIn(subjectIds) })
              .select('name')
              .lean()
          : [],
      ]);
      const teacherName = new Map(teachers.map((t) => [t._id.toString(), t.displayName]));
      const subjectName = new Map(subjects.map((s) => [s._id.toString(), s.name]));
      return {
        courses: courses.map((c) => ({
          id: c._id.toString(),
          title: c.title,
          description: c.description,
          subject: c.subjectId ? (subjectName.get(c.subjectId.toString()) ?? null) : null,
          level: c.level ?? null,
          teachers: c.teacherIds
            .map((t) => teacherName.get(t.toString()))
            .filter((name): name is string => Boolean(name)),
        })),
        packs: await packDtos(packs, true),
      };
    },

    packDtos,
  };
}
