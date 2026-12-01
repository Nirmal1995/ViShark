import { randomUUID } from 'node:crypto';
import type {
  AgendaItemDto,
  AssignmentDto,
  CourseworkFileDto,
  CreateAssignmentBody,
  DownloadDto,
  FileUploadDto,
  GradeBody,
  StartFileUploadBody,
  SubmissionDto,
  SubmissionRowDto,
  SubmitBody,
  UpdateAssignmentBody,
} from '@streamhub/contracts';
import { COURSEWORK_MAX_FILES } from '@streamhub/contracts';
import mongoose, { Types } from 'mongoose';
import type { Logger } from 'pino';
import { AppError, forbidden, invalidField, notFound } from '../../common/errors.ts';
import { can } from '@streamhub/shared';
import type { Mailer, MailMessage } from '../../infrastructure/mailer.ts';
import type { ObjectStorage } from '../../infrastructure/storage.ts';
import type { AuthenticatedUser } from '../../middleware/authenticate.ts';
import { isAdministrator, managesCourse } from '../courses/course-access.ts';
import { CourseModel } from '../courses/course.model.ts';
import { EnrolmentModel } from '../courses/enrolment.model.ts';
import { UserModel, inboxOf } from '../users/user.model.ts';
import {
  AssignmentModel,
  CourseworkFileModel,
  SubmissionModel,
  type Assignment,
  type CourseworkFile,
  type Submission,
} from './coursework.models.ts';
import { assignmentPublishedEmail, gradeReleasedEmail } from './emails.ts';
import { COURSEWORK_SIGNATURE_BYTES, courseworkMatchesType } from './file-signature.ts';

export type CourseworkService = ReturnType<typeof createCourseworkService>;

type Viewer = Pick<AuthenticatedUser, '_id' | 'role'>;
type Access = { manager: boolean; student: boolean };

const idsIn = (values: readonly unknown[]) => mongoose.trusted({ $in: values }) as never;
const PENDING_TTL_MS = 24 * 3_600_000;
/** Unattached uploads one person may have open on one assignment (abuse limit). */
const MAX_PENDING_FILES = 20;
const DOWNLOAD_TTL_SECONDS = 300;
const PENDING_PREFIX = 'coursework/pending/';
const FILES_PREFIX = 'coursework/files/';
/** The tag GuardDuty Malware Protection for S3 writes on every scanned object. */
const SCAN_TAG = 'GuardDutyMalwareScanStatus';

const toFileDto = (file: CourseworkFile): CourseworkFileDto => ({
  id: file._id.toString(),
  fileName: file.fileName,
  contentType: file.contentType,
  sizeBytes: file.sizeBytes,
});

function stateOf(assignment: Pick<Assignment, 'dueAt'>, submission: Submission | null) {
  if (!submission) return 'MISSING' as const;
  if (submission.gradedAt) return 'GRADED' as const;
  return submission.submittedAt > assignment.dueAt ? ('LATE' as const) : ('SUBMITTED' as const);
}

/**
 * Assignments, submissions and grading (ADR-054).
 *
 * Who can do what is decided here from the course, never from the client:
 * course managers (its teachers and administrators) set and grade work;
 * enrolled students see published assignments and hand in their own. To
 * anyone else an assignment does not exist (404).
 */
export function createCourseworkService(deps: {
  storage: ObjectStorage;
  mailer: Mailer;
  logger: Logger;
  settings: { webOrigin: string; uploadUrlTtlSeconds: number; malwareScan?: 'off' | 'required' };
  now?: () => Date;
}) {
  const { storage, settings } = deps;
  const log = deps.logger.child({ component: 'coursework' });
  const now = deps.now ?? (() => new Date());
  const linkTo = (a: Pick<Assignment, '_id' | 'courseId'>) =>
    `${settings.webOrigin}/courses/${a.courseId.toString()}/assignments/${a._id.toString()}`;

  /** Emails one at a time in the background, so a class does not hit the SES rate. */
  function sendAll(messages: MailMessage[], event: string): void {
    void (async () => {
      for (const message of messages) {
        try {
          await deps.mailer.send(message);
          log.info({ event: `${event}.sent` }, 'email sent');
        } catch (err) {
          log.error({ event: `${event}.failed`, err }, 'email delivery failed');
        }
      }
    })();
  }

  async function accessTo(viewer: Viewer, courseId: Types.ObjectId | string): Promise<Access> {
    const manager = await managesCourse(viewer, courseId);
    if (manager) return { manager, student: false };
    const [course, enrolled] = await Promise.all([
      CourseModel.exists({ _id: courseId, status: 'ACTIVE' }),
      EnrolmentModel.exists({ courseId, userId: viewer._id }),
    ]);
    return { manager: false, student: Boolean(course && enrolled) };
  }

  /** The assignment and the viewer's access, or 404 (drafts are hidden from students). */
  async function visibleAssignment(viewer: Viewer, id: string) {
    const assignment = await AssignmentModel.findById(id).lean<Assignment>();
    if (!assignment) throw notFound();
    const access = await accessTo(viewer, assignment.courseId);
    if (!access.manager && !(access.student && assignment.status !== 'DRAFT')) throw notFound();
    return { assignment, access };
  }

  async function managedAssignment(viewer: Viewer, id: string) {
    const found = await visibleAssignment(viewer, id);
    if (!found.access.manager) throw forbidden('Only the course’s teachers can do this');
    return found.assignment;
  }

  /**
   * Checks an uploaded file before it is attached: it exists, has exactly the
   * declared size and starts with the declared type's signature. A file that
   * fails is deleted.
   */
  async function verify(file: CourseworkFile): Promise<void> {
    const head = await storage.head(file.key);
    let valid = Boolean(head && head.sizeBytes === file.sizeBytes);
    if (valid) {
      const bytes = await storage.readRange(
        file.key,
        0,
        Math.min(COURSEWORK_SIGNATURE_BYTES, file.sizeBytes) - 1,
      );
      valid = courseworkMatchesType(bytes, file.contentType);
    }
    if (!valid) {
      await storage.delete(file.key);
      await CourseworkFileModel.deleteOne({ _id: file._id });
      log.warn(
        { event: 'coursework.file.rejected', fileId: file._id.toString(), uploaded: Boolean(head) },
        'file failed verification',
      );
      throw invalidField(
        'fileIds',
        head
          ? `${file.fileName} is not a valid ${file.contentType} file`
          : `${file.fileName} was not uploaded`,
      );
    }
  }

  /**
   * Moves a verified upload from coursework/pending/ to coursework/files/
   * (ADR-058). Anything left under pending/ was never attached, and the
   * bucket's lifecycle rule deletes it after two days; files/ is the prefix
   * GuardDuty scans. Uploads from before ADR-058 have neither prefix and stay
   * where they are.
   */
  async function promote(file: CourseworkFile): Promise<void> {
    const update = { status: 'ATTACHED' as const, expiresAt: null };
    if (!file.key.startsWith(PENDING_PREFIX)) {
      await CourseworkFileModel.updateOne({ _id: file._id }, { $set: update });
      return;
    }
    const pendingKey = file.key;
    const key = FILES_PREFIX + pendingKey.slice(PENDING_PREFIX.length);
    await storage.copy(pendingKey, key);
    await CourseworkFileModel.updateOne({ _id: file._id }, { $set: { ...update, key } });
    file.key = key;
    await storage.delete(pendingKey).catch((err: unknown) => {
      // The lifecycle rule removes it in two days anyway.
      log.warn({ event: 'coursework.file.cleanup_failed', err }, 'pending copy not deleted');
    });
  }

  /** Verifies and attaches the given files; any not in `ids` that `previous` had are deleted. */
  async function attach(
    ids: string[],
    filter: Pick<CourseworkFile, 'assignmentId' | 'purpose'> & { ownerId?: Types.ObjectId },
    previous: Types.ObjectId[],
  ): Promise<CourseworkFile[]> {
    const unique = [...new Set(ids)];
    const files = unique.length
      ? await CourseworkFileModel.find({ _id: idsIn(unique), ...filter }).lean<CourseworkFile[]>()
      : [];
    if (files.length !== unique.length) {
      throw invalidField('fileIds', 'one or more files do not exist or are not yours');
    }
    for (const file of files) {
      if (file.status === 'PENDING') {
        await verify(file);
        await promote(file);
      }
    }
    const keep = new Set(unique);
    const dropped = previous.filter((id) => !keep.has(id.toString()));
    if (dropped.length) {
      const old = await CourseworkFileModel.find({ _id: idsIn(dropped) }).lean<CourseworkFile[]>();
      await Promise.all(old.map((f) => storage.delete(f.key)));
      await CourseworkFileModel.deleteMany({ _id: idsIn(dropped) });
    }
    const byId = new Map(files.map((f) => [f._id.toString(), f]));
    return unique.map((id) => byId.get(id)!);
  }

  /**
   * With the virus scan on (ADR-058), a file is handed out only once GuardDuty
   * tagged it clean. Not tagged yet: try again in a minute. Infected, or not
   * scannable: never, and it is logged.
   */
  async function checkScanned(file: CourseworkFile): Promise<void> {
    const result = await storage.tag(file.key, SCAN_TAG);
    if (result === 'NO_THREATS_FOUND') return;
    if (result === null) {
      throw new AppError(
        409,
        'FILE_BEING_SCANNED',
        'This file is still being checked for viruses. Try again in a minute.',
      );
    }
    log.warn(
      { event: 'coursework.file.blocked', fileId: file._id.toString(), scan: result },
      'download refused by the virus scan',
    );
    throw new AppError(
      403,
      'FILE_BLOCKED',
      result === 'THREATS_FOUND'
        ? 'This file failed the virus check and cannot be downloaded.'
        : 'This file could not be checked for viruses. Ask for it to be uploaded again.',
    );
  }

  async function filesById(ids: Types.ObjectId[]) {
    const files = ids.length
      ? await CourseworkFileModel.find({ _id: idsIn(ids) }).lean<CourseworkFile[]>()
      : [];
    return new Map(files.map((f) => [f._id.toString(), f]));
  }

  function submissionDto(
    assignment: Assignment,
    submission: Submission,
    files: Map<string, CourseworkFile>,
  ): SubmissionDto {
    return {
      id: submission._id.toString(),
      state: stateOf(assignment, submission),
      submittedAt: submission.submittedAt.toISOString(),
      late: submission.submittedAt > assignment.dueAt,
      comment: submission.comment,
      files: submission.fileIds
        .map((id) => files.get(id.toString()))
        .filter((f): f is CourseworkFile => Boolean(f))
        .map(toFileDto),
      mark: submission.mark,
      feedback: submission.feedback,
      gradedAt: submission.gradedAt?.toISOString() ?? null,
    };
  }

  async function toDtos(viewer: Viewer, assignments: Assignment[], access: Access) {
    if (assignments.length === 0) return [];
    const ids = assignments.map((a) => a._id);
    const [mine, counts, studentCount] = await Promise.all([
      access.student
        ? SubmissionModel.find({ assignmentId: idsIn(ids), studentId: viewer._id }).lean<
            Submission[]
          >()
        : [],
      access.manager
        ? SubmissionModel.aggregate<{ _id: Types.ObjectId; submitted: number; graded: number }>([
            { $match: { assignmentId: { $in: ids } } },
            {
              $group: {
                _id: '$assignmentId',
                submitted: { $sum: 1 },
                graded: { $sum: { $cond: [{ $ne: ['$gradedAt', null] }, 1, 0] } },
              },
            },
          ])
        : [],
      access.manager
        ? EnrolmentModel.countDocuments({ courseId: assignments[0]!.courseId })
        : Promise.resolve(0),
    ]);
    const files = await filesById([
      ...assignments.flatMap((a) => a.attachmentIds),
      ...mine.flatMap((s) => s.fileIds),
    ]);
    const mineBy = new Map(mine.map((s) => [s.assignmentId.toString(), s]));
    const countBy = new Map(counts.map((c) => [c._id.toString(), c]));
    return assignments.map((a): AssignmentDto => {
      const own = mineBy.get(a._id.toString());
      const count = countBy.get(a._id.toString());
      return {
        id: a._id.toString(),
        courseId: a.courseId.toString(),
        title: a.title,
        instructions: a.instructions,
        dueAt: a.dueAt.toISOString(),
        maxMark: a.maxMark,
        status: a.status,
        attachments: a.attachmentIds
          .map((id) => files.get(id.toString()))
          .filter((f): f is CourseworkFile => Boolean(f))
          .map(toFileDto),
        counts: access.manager
          ? {
              students: studentCount,
              submitted: count?.submitted ?? 0,
              graded: count?.graded ?? 0,
            }
          : null,
        mySubmission: own ? submissionDto(a, own, files) : null,
        canManage: access.manager,
        createdAt: a.createdAt.toISOString(),
      };
    });
  }

  async function announce(assignment: Assignment): Promise<void> {
    const course = await CourseModel.findById(assignment.courseId).select('title').lean();
    const studentIds = await EnrolmentModel.find({ courseId: assignment.courseId }).distinct(
      'userId',
    );
    const students = studentIds.length
      ? await UserModel.find({ _id: idsIn(studentIds), status: 'ACTIVE' })
          .select('email contactEmail displayName')
          .lean()
      : [];
    sendAll(
      students.map((s) =>
        assignmentPublishedEmail(
          inboxOf(s),
          s.displayName,
          course?.title ?? 'your course',
          assignment,
          linkTo(assignment),
        ),
      ),
      'coursework.email.published',
    );
    log.info(
      {
        event: 'coursework.assignment.published',
        assignmentId: assignment._id.toString(),
        recipients: students.length,
      },
      'assignment published',
    );
  }

  return {
    /**
     * Assignments due between from and to across the viewer's courses: the
     * ones they teach (with work waiting to be graded) and the ones they are
     * enrolled in (with their own state). At most 31 days.
     */
    async agenda(viewer: Viewer, from: Date, to: Date): Promise<AgendaItemDto[]> {
      if (to <= from || to.getTime() - from.getTime() > 31 * 86_400_000) {
        throw invalidField('to', 'must be after from and at most 31 days later');
      }
      const admin = isAdministrator(viewer);
      const [taught, enrolled] = await Promise.all([
        admin || can(viewer.role, 'lesson:manage-own')
          ? CourseModel.find({ status: 'ACTIVE', ...(admin ? {} : { teacherIds: viewer._id }) })
              .select('title')
              .lean()
          : [],
        EnrolmentModel.find({ userId: viewer._id }).distinct('courseId'),
      ]);
      const taughtIds = new Set(taught.map((c) => c._id.toString()));
      const studentCourses = enrolled.length
        ? await CourseModel.find({ _id: idsIn(enrolled), status: 'ACTIVE' })
            .select('title')
            .lean()
        : [];
      const titleOf = new Map(
        [...taught, ...studentCourses].map((c) => [c._id.toString(), c.title]),
      );
      const studentIds = studentCourses
        .map((c) => c._id)
        .filter((id) => !taughtIds.has(id.toString()));
      const window = mongoose.trusted({ $gte: from, $lte: to });
      const [teaching, studying] = await Promise.all([
        taught.length
          ? AssignmentModel.find({ courseId: idsIn(taught.map((c) => c._id)), dueAt: window })
              .sort({ dueAt: 1 })
              .limit(200)
              .lean<Assignment[]>()
          : [],
        studentIds.length
          ? AssignmentModel.find({
              courseId: idsIn(studentIds),
              status: idsIn(['PUBLISHED', 'CLOSED']),
              dueAt: window,
            })
              .sort({ dueAt: 1 })
              .limit(200)
              .lean<Assignment[]>()
          : [],
      ]);
      const [ungraded, mine] = await Promise.all([
        teaching.length
          ? SubmissionModel.aggregate<{ _id: Types.ObjectId; count: number }>([
              {
                $match: { assignmentId: { $in: teaching.map((a) => a._id) }, gradedAt: null },
              },
              { $group: { _id: '$assignmentId', count: { $sum: 1 } } },
            ])
          : [],
        studying.length
          ? SubmissionModel.find({
              assignmentId: idsIn(studying.map((a) => a._id)),
              studentId: viewer._id,
            }).lean<Submission[]>()
          : [],
      ]);
      const ungradedBy = new Map(ungraded.map((u) => [u._id.toString(), u.count]));
      const mineBy = new Map(mine.map((s) => [s.assignmentId.toString(), s]));
      const item = (a: Assignment, teacher: boolean): AgendaItemDto => ({
        assignmentId: a._id.toString(),
        courseId: a.courseId.toString(),
        courseTitle: titleOf.get(a.courseId.toString()) ?? '',
        title: a.title,
        dueAt: a.dueAt.toISOString(),
        status: a.status,
        state: teacher ? null : stateOf(a, mineBy.get(a._id.toString()) ?? null),
        toGrade: teacher ? (ungradedBy.get(a._id.toString()) ?? 0) : null,
      });
      return [...teaching.map((a) => item(a, true)), ...studying.map((a) => item(a, false))].sort(
        (x, y) => x.dueAt.localeCompare(y.dueAt),
      );
    },

    async listForCourse(viewer: Viewer, courseId: string): Promise<AssignmentDto[]> {
      const access = await accessTo(viewer, courseId);
      if (!access.manager && !access.student) throw notFound();
      const assignments = await AssignmentModel.find({
        courseId,
        ...(access.manager ? {} : { status: idsIn(['PUBLISHED', 'CLOSED']) }),
      })
        .sort({ dueAt: 1, _id: 1 })
        .limit(200)
        .lean<Assignment[]>();
      return toDtos(viewer, assignments, access);
    },

    async get(viewer: Viewer, id: string): Promise<AssignmentDto> {
      const { assignment, access } = await visibleAssignment(viewer, id);
      const [dto] = await toDtos(viewer, [assignment], access);
      return dto!;
    },

    async create(viewer: AuthenticatedUser, courseId: string, body: CreateAssignmentBody) {
      const access = await accessTo(viewer, courseId);
      if (!access.manager) {
        if (access.student) throw forbidden('Only the course’s teachers can set assignments');
        throw notFound();
      }
      const assignment = await AssignmentModel.create({
        courseId: new Types.ObjectId(courseId),
        title: body.title,
        instructions: body.instructions,
        dueAt: new Date(body.dueAt),
        maxMark: body.maxMark,
        createdBy: viewer._id,
      });
      const [dto] = await toDtos(viewer, [assignment.toObject()], access);
      return dto!;
    },

    async update(viewer: AuthenticatedUser, id: string, body: UpdateAssignmentBody) {
      const assignment = await managedAssignment(viewer, id);
      const set: Partial<Assignment> = {};
      if (body.title !== undefined) set.title = body.title;
      if (body.instructions !== undefined) set.instructions = body.instructions;
      if (body.dueAt !== undefined) set.dueAt = new Date(body.dueAt);
      if (body.maxMark !== undefined) {
        const highest = await SubmissionModel.findOne({ assignmentId: assignment._id })
          .sort({ mark: -1 })
          .select('mark')
          .lean();
        if (typeof highest?.mark === 'number' && body.maxMark < highest.mark) {
          throw invalidField('maxMark', 'lower than a mark already given');
        }
        set.maxMark = body.maxMark;
      }
      let publishing = false;
      if (body.status !== undefined && body.status !== assignment.status) {
        if (
          body.status === 'DRAFT' &&
          (await SubmissionModel.exists({ assignmentId: assignment._id }))
        ) {
          throw new AppError(
            409,
            'HAS_SUBMISSIONS',
            'Students have handed in work: close the assignment instead',
          );
        }
        set.status = body.status;
        publishing = body.status === 'PUBLISHED' && !assignment.publishedAt;
        if (publishing) set.publishedAt = now();
      }
      if (body.attachmentIds) {
        const files = await attach(
          body.attachmentIds,
          { assignmentId: assignment._id, purpose: 'ASSIGNMENT' },
          assignment.attachmentIds,
        );
        set.attachmentIds = files.map((f) => f._id);
      }
      const updated = await AssignmentModel.findByIdAndUpdate(
        assignment._id,
        { $set: set },
        { returnDocument: 'after' },
      ).lean<Assignment>();
      if (!updated) throw notFound();
      if (publishing) await announce(updated);
      const [dto] = await toDtos(viewer, [updated], { manager: true, student: false });
      return dto!;
    },

    /** Only drafts can be deleted; their attachments go too. */
    async remove(viewer: AuthenticatedUser, id: string): Promise<void> {
      const assignment = await managedAssignment(viewer, id);
      if (assignment.status !== 'DRAFT') {
        throw new AppError(409, 'NOT_DRAFT', 'Only a draft can be deleted; close it instead');
      }
      const files = await CourseworkFileModel.find({ assignmentId: assignment._id }).lean<
        CourseworkFile[]
      >();
      await Promise.all(files.map((f) => storage.delete(f.key)));
      await CourseworkFileModel.deleteMany({ assignmentId: assignment._id });
      await AssignmentModel.deleteOne({ _id: assignment._id });
    },

    /**
     * An upload URL for one file. Teachers upload attachments; enrolled
     * students upload their work while the assignment is open and not graded.
     */
    async startUpload(
      viewer: AuthenticatedUser,
      id: string,
      body: StartFileUploadBody,
    ): Promise<FileUploadDto> {
      const { assignment, access } = await visibleAssignment(viewer, id);
      const purpose = access.manager ? 'ASSIGNMENT' : 'SUBMISSION';
      if (purpose === 'SUBMISSION') {
        if (assignment.status !== 'PUBLISHED') {
          throw new AppError(409, 'ASSIGNMENT_CLOSED', 'This assignment no longer takes work');
        }
        const graded = await SubmissionModel.exists({
          assignmentId: assignment._id,
          studentId: viewer._id,
          gradedAt: mongoose.trusted({ $ne: null }),
        });
        if (graded) throw new AppError(409, 'ALREADY_GRADED', 'Your work has been graded');
      }
      const pending = await CourseworkFileModel.countDocuments({
        assignmentId: assignment._id,
        ownerId: viewer._id,
        status: 'PENDING',
      });
      if (pending >= MAX_PENDING_FILES) {
        throw new AppError(429, 'TOO_MANY_UPLOADS', 'Too many unfinished uploads; try again later');
      }
      const key = `${PENDING_PREFIX}${assignment.courseId.toString()}/${assignment._id.toString()}/${randomUUID()}`;
      const file = await CourseworkFileModel.create({
        key,
        ownerId: viewer._id,
        courseId: assignment.courseId,
        assignmentId: assignment._id,
        purpose,
        fileName: body.fileName,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        expiresAt: new Date(now().getTime() + PENDING_TTL_MS),
      });
      const ttl = settings.uploadUrlTtlSeconds;
      return {
        file: toFileDto(file.toObject()),
        uploadUrl: await storage.presignPut(key, body.contentType, body.sizeBytes, ttl),
        headers: { 'Content-Type': body.contentType },
        expiresAt: new Date(now().getTime() + ttl * 1000).toISOString(),
      };
    },

    /** Hand in (or replace) the student's work. Late work is accepted and marked late. */
    async submit(viewer: AuthenticatedUser, id: string, body: SubmitBody): Promise<SubmissionDto> {
      const { assignment, access } = await visibleAssignment(viewer, id);
      if (!access.student) throw forbidden('Only enrolled students hand in work');
      if (assignment.status !== 'PUBLISHED') {
        throw new AppError(409, 'ASSIGNMENT_CLOSED', 'This assignment no longer takes work');
      }
      const existing = await SubmissionModel.findOne({
        assignmentId: assignment._id,
        studentId: viewer._id,
      }).lean<Submission>();
      if (existing?.gradedAt) {
        throw new AppError(409, 'ALREADY_GRADED', 'Your work has been graded');
      }
      if (body.fileIds.length > COURSEWORK_MAX_FILES) {
        throw invalidField('fileIds', `at most ${COURSEWORK_MAX_FILES} files`);
      }
      const files = await attach(
        body.fileIds,
        { assignmentId: assignment._id, purpose: 'SUBMISSION', ownerId: viewer._id },
        existing?.fileIds ?? [],
      );
      const submission = await SubmissionModel.findOneAndUpdate(
        { assignmentId: assignment._id, studentId: viewer._id },
        {
          $set: {
            fileIds: files.map((f) => f._id),
            comment: body.comment,
            submittedAt: now(),
          },
          $setOnInsert: { courseId: assignment.courseId },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean<Submission>();
      log.info(
        {
          event: 'coursework.submitted',
          assignmentId: assignment._id.toString(),
          userId: viewer._id.toString(),
          files: files.length,
          resubmitted: Boolean(existing),
        },
        'work handed in',
      );
      return submissionDto(
        assignment,
        submission,
        new Map(files.map((f) => [f._id.toString(), f])),
      );
    },

    /** Every enrolled student, with their submission state. */
    async listSubmissions(viewer: AuthenticatedUser, id: string): Promise<SubmissionRowDto[]> {
      const assignment = await managedAssignment(viewer, id);
      const studentIds = await EnrolmentModel.find({ courseId: assignment.courseId }).distinct(
        'userId',
      );
      const [students, submissions] = await Promise.all([
        studentIds.length
          ? UserModel.find({ _id: idsIn(studentIds) })
              .select('email displayName')
              .sort({ displayName: 1 })
              .lean()
          : [],
        SubmissionModel.find({ assignmentId: assignment._id }).lean<Submission[]>(),
      ]);
      const files = await filesById(submissions.flatMap((s) => s.fileIds));
      const byStudent = new Map(submissions.map((s) => [s.studentId.toString(), s]));
      return students.map((student) => {
        const submission = byStudent.get(student._id.toString()) ?? null;
        return {
          student: {
            id: student._id.toString(),
            displayName: student.displayName,
            email: student.email,
          },
          state: stateOf(assignment, submission),
          submission: submission ? submissionDto(assignment, submission, files) : null,
        };
      });
    },

    /** Marks and feedback are released to the student as soon as they are saved. */
    async grade(viewer: AuthenticatedUser, submissionId: string, body: GradeBody) {
      const submission = await SubmissionModel.findById(submissionId).lean<Submission>();
      if (!submission) throw notFound();
      const assignment = await managedAssignment(viewer, submission.assignmentId.toString());
      if (body.mark > assignment.maxMark) {
        throw invalidField('mark', `at most ${assignment.maxMark}`);
      }
      const updated = await SubmissionModel.findByIdAndUpdate(
        submission._id,
        {
          $set: {
            mark: body.mark,
            feedback: body.feedback,
            gradedBy: viewer._id,
            gradedAt: now(),
          },
        },
        { returnDocument: 'after' },
      ).lean<Submission>();
      const student = await UserModel.findById(submission.studentId)
        .select('email contactEmail displayName status')
        .lean();
      if (student?.status === 'ACTIVE') {
        sendAll(
          [
            gradeReleasedEmail(
              inboxOf(student),
              student.displayName,
              assignment.title,
              linkTo(assignment),
              Boolean(submission.gradedAt),
            ),
          ],
          'coursework.email.graded',
        );
      }
      log.info(
        {
          event: 'coursework.graded',
          submissionId,
          regraded: Boolean(submission.gradedAt),
        },
        'work graded',
      );
      return submissionDto(assignment, updated!, await filesById(updated!.fileIds));
    },

    /** A short-lived download link, for whoever may see the file. */
    async download(viewer: AuthenticatedUser, fileId: string): Promise<DownloadDto> {
      const file = await CourseworkFileModel.findById(fileId).lean<CourseworkFile>();
      if (!file || file.status !== 'ATTACHED') throw notFound();
      const owner = file.ownerId.equals(viewer._id);
      let allowed = owner || isAdministrator(viewer);
      if (!allowed) {
        const { access } = await visibleAssignment(viewer, file.assignmentId.toString()).catch(
          () => ({ access: { manager: false, student: false } }),
        );
        allowed = access.manager || (file.purpose === 'ASSIGNMENT' && access.student);
      }
      if (!allowed) throw notFound();
      if (settings.malwareScan === 'required') await checkScanned(file);
      return {
        url: await storage.presignDownload(file.key, file.fileName, DOWNLOAD_TTL_SECONDS),
        expiresAt: new Date(now().getTime() + DOWNLOAD_TTL_SECONDS * 1000).toISOString(),
      };
    },
  };
}
