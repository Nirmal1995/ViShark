import type {
  CourseDetailDto,
  CourseDto,
  CoursesQuery,
  CreateCourseBody,
  CreateLessonBody,
  EnrolmentDto,
  LessonDto,
  PaginationQuery,
  UpdateCourseBody,
} from '@streamhub/contracts';
import mongoose, { Types } from 'mongoose';
import { invalidField, notFound } from '../../common/errors.ts';
import { pageMeta, skipFor } from '../../common/pagination.ts';
import type { AuthenticatedUser } from '../../middleware/authenticate.ts';
import { CategoryModel } from '../categories/category.model.ts';
import { UserModel } from '../users/user.model.ts';
import { toAdminVideoDto, toCatalogueVideoDto } from '../videos/video.dto.ts';
import { VideoModel } from '../videos/video.model.ts';
import {
  WATCHABLE,
  createVideo,
  withCategories,
  type LeanVideo,
} from '../videos/videos.service.ts';
import { inScope, isAdministrator, managesCourse, watchableCourses } from './course-access.ts';
import { CourseModel, type LeanCourse } from './course.model.ts';
import { EnrolmentModel } from './enrolment.model.ts';

type Viewer = Pick<AuthenticatedUser, '_id' | 'role'>;

/** An $in filter the server builds itself (sanitizeFilter would neutralise it otherwise). */
const idsIn = (values: readonly unknown[]) => mongoose.trusted({ $in: values }) as never;

async function assertSubject(subjectId: string | null | undefined): Promise<void> {
  if (subjectId && !(await CategoryModel.exists({ _id: subjectId }))) {
    throw invalidField('subjectId', 'subject does not exist');
  }
}

/** Everything a page of course DTOs needs, in a fixed number of queries. */
async function decorate(courses: LeanCourse[], viewer: Viewer): Promise<CourseDto[]> {
  if (courses.length === 0) return [];
  const courseIds = courses.map((c) => c._id);
  const teacherIds = [...new Set(courses.flatMap((c) => c.teacherIds.map((t) => t.toString())))];
  const subjectIds = [
    ...new Set(courses.map((c) => c.subjectId?.toString()).filter(Boolean) as string[]),
  ];
  const [teachers, subjects, counts] = await Promise.all([
    teacherIds.length
      ? UserModel.find({ _id: idsIn(teacherIds) })
          .select('displayName')
          .lean()
      : [],
    subjectIds.length
      ? CategoryModel.find({ _id: idsIn(subjectIds) })
          .select('name slug')
          .lean()
      : [],
    VideoModel.aggregate<{ _id: Types.ObjectId; all: number; watchable: number }>([
      { $match: { courseId: { $in: courseIds }, deletedAt: null } },
      {
        $group: {
          _id: '$courseId',
          all: { $sum: 1 },
          watchable: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$publicationStatus', WATCHABLE.publicationStatus] },
                    { $eq: ['$processingStatus', WATCHABLE.processingStatus] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);
  const teacherById = new Map(teachers.map((t) => [t._id.toString(), t.displayName]));
  const subjectById = new Map(subjects.map((s) => [s._id.toString(), s]));
  const countById = new Map(counts.map((c) => [c._id.toString(), c]));
  const admin = isAdministrator(viewer);

  return courses.map((course) => {
    const teaches = course.teacherIds.some((t) => t.equals(viewer._id));
    const access = admin ? 'ADMIN' : teaches ? 'TEACHER' : 'STUDENT';
    const subject = course.subjectId ? subjectById.get(course.subjectId.toString()) : undefined;
    const count = countById.get(course._id.toString());
    return {
      id: course._id.toString(),
      title: course.title,
      description: course.description,
      subject: subject
        ? { id: subject._id.toString(), name: subject.name, slug: subject.slug }
        : null,
      level: course.level ?? null,
      status: course.status,
      teachers: course.teacherIds
        .map((t) => ({ id: t.toString(), displayName: teacherById.get(t.toString()) }))
        .filter((t): t is { id: string; displayName: string } => Boolean(t.displayName)),
      lessonCount: access === 'STUDENT' ? (count?.watchable ?? 0) : (count?.all ?? 0),
      access,
      createdAt: course.createdAt.toISOString(),
    };
  });
}

export async function listCourses(viewer: Viewer, query: CoursesQuery) {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (!isAdministrator(viewer)) {
    const scope = await watchableCourses(viewer);
    filter._id = idsIn(scope === 'all' ? [] : scope);
  }
  const [courses, total] = await Promise.all([
    CourseModel.find(filter)
      .sort({ title: 1, _id: 1 })
      .skip(skipFor(query))
      .limit(query.pageSize)
      .lean<LeanCourse[]>(),
    CourseModel.countDocuments(filter),
  ]);
  return { items: await decorate(courses, viewer), meta: pageMeta(query, total) };
}

/** 404 unless the viewer may see the course: no hint that other courses exist. */
async function visibleCourse(viewer: Viewer, id: string) {
  const course = await CourseModel.findById(id).lean<LeanCourse>();
  if (!course) throw notFound();
  const manager = await managesCourse(viewer, course._id);
  if (!manager && !inScope(await watchableCourses(viewer), course._id)) throw notFound();
  return { course, manager };
}

export async function getCourse(viewer: Viewer, id: string): Promise<CourseDetailDto> {
  const { course, manager } = await visibleCourse(viewer, id);
  const [dto] = await decorate([course], viewer);
  const videos = await VideoModel.find({
    courseId: course._id,
    ...(manager ? { deletedAt: null } : WATCHABLE),
  })
    .sort({ position: 1, _id: 1 })
    .lean<LeanVideo[]>();
  const categoryOf = await withCategories(videos);
  // Teachers' school addresses for the people who can open this course
  // (ADR-053), so students know where to write.
  const teachers = course.teacherIds.length
    ? await UserModel.find({ _id: idsIn(course.teacherIds), status: 'ACTIVE' })
        .select('email displayName')
        .lean()
    : [];
  const lessons: LessonDto[] = videos.map((video) => {
    if (!manager)
      return { ...toCatalogueVideoDto(video, categoryOf(video)), position: video.position };
    const full = toAdminVideoDto(video, categoryOf(video));
    return {
      ...toCatalogueVideoDto(video, categoryOf(video)),
      position: video.position,
      publicationStatus: full.publicationStatus,
      processingStatus: full.processingStatus,
    };
  });
  return {
    ...dto!,
    lessons,
    teacherContacts: teachers.map((t) => ({
      id: t._id.toString(),
      displayName: t.displayName,
      email: t.email,
    })),
  };
}

export async function createCourse(createdBy: Types.ObjectId, body: CreateCourseBody) {
  await assertSubject(body.subjectId);
  const course = await CourseModel.create({ ...body, createdBy });
  const [dto] = await decorate([course.toObject()], {
    _id: createdBy,
    role: 'ADMIN',
  });
  return dto!;
}

export async function updateCourse(viewer: Viewer, id: string, body: UpdateCourseBody) {
  await assertSubject(body.subjectId);
  // Explicit field list: teachers, creator and timestamps cannot be set here.
  const set: Record<string, unknown> = {};
  for (const key of ['title', 'description', 'subjectId', 'level', 'status'] as const) {
    if (body[key] !== undefined) set[key] = body[key];
  }
  const course = await CourseModel.findByIdAndUpdate(
    id,
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  ).lean<LeanCourse>();
  if (!course) throw notFound();
  const [dto] = await decorate([course], viewer);
  return { course: dto!, changed: Object.keys(set) };
}

/** Teachers must be active (or invited) accounts with the TEACHER or ADMIN role. */
export async function setTeachers(viewer: Viewer, id: string, teacherIds: string[]) {
  if (teacherIds.length) {
    const found = await UserModel.countDocuments({
      _id: idsIn(teacherIds),
      role: idsIn(['TEACHER', 'ADMIN']),
      status: idsIn(['ACTIVE', 'INVITED']),
    });
    if (found !== teacherIds.length) {
      throw invalidField('teacherIds', 'every teacher must be an active teacher or administrator');
    }
  }
  const course = await CourseModel.findByIdAndUpdate(
    id,
    { $set: { teacherIds: teacherIds.map((t) => new Types.ObjectId(t)) } },
    { returnDocument: 'after' },
  ).lean<LeanCourse>();
  if (!course) throw notFound();
  const [dto] = await decorate([course], viewer);
  return dto!;
}

export async function listEnrolments(courseId: string, page: PaginationQuery) {
  if (!(await CourseModel.exists({ _id: courseId }))) throw notFound();
  const filter = { courseId: new Types.ObjectId(courseId) };
  const [enrolments, total] = await Promise.all([
    EnrolmentModel.find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .skip(skipFor(page))
      .limit(page.pageSize)
      .lean(),
    EnrolmentModel.countDocuments(filter),
  ]);
  const users = await UserModel.find({ _id: idsIn(enrolments.map((e) => e.userId)) })
    .select('email displayName status')
    .lean();
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const items: EnrolmentDto[] = enrolments.flatMap((e) => {
    const user = userById.get(e.userId.toString());
    return user
      ? [
          {
            userId: user._id.toString(),
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            enrolledAt: e.createdAt.toISOString(),
          },
        ]
      : [];
  });
  return { items, meta: pageMeta(page, total) };
}

/** Idempotent: enrolling someone twice changes nothing. Only students can be enrolled. */
export async function enrol(enrolledBy: Types.ObjectId, courseId: string, userIds: string[]) {
  if (!(await CourseModel.exists({ _id: courseId }))) throw notFound();
  const students = await UserModel.countDocuments({
    _id: idsIn(userIds),
    role: 'STUDENT',
    status: idsIn(['ACTIVE', 'INVITED']),
  });
  if (students !== userIds.length) {
    throw invalidField('userIds', 'every user must be an active or invited student');
  }
  const course = new Types.ObjectId(courseId);
  const result = await EnrolmentModel.bulkWrite(
    userIds.map((userId) => ({
      updateOne: {
        filter: { courseId: course, userId: new Types.ObjectId(userId) },
        update: { $setOnInsert: { enrolledBy } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  return { added: result.upsertedCount };
}

export async function unenrol(courseId: string, userId: string) {
  const removed = await EnrolmentModel.deleteOne({ courseId, userId });
  if (removed.deletedCount === 0) throw notFound();
}

/** A new lesson goes last; it starts as a draft without a file, like any video. */
export async function createLesson(
  owner: Types.ObjectId,
  courseId: string,
  body: CreateLessonBody,
) {
  const course = await CourseModel.findById(courseId).select('subjectId').lean();
  if (!course) throw notFound();
  const last = await VideoModel.findOne({ courseId: course._id, deletedAt: null })
    .sort({ position: -1 })
    .select('position')
    .lean();
  const position = (last?.position ?? 0) + 1;
  const video = await createVideo(
    owner,
    {
      title: body.title,
      description: body.description,
      categoryId: course.subjectId?.toString() ?? null,
      visibility: 'PUBLIC',
    },
    { courseId: course._id, position },
  );
  return { ...video, position };
}

/** The new order must list every lesson of the course exactly once. */
export async function reorderLessons(courseId: string, videoIds: string[]) {
  if (!(await CourseModel.exists({ _id: courseId }))) throw notFound();
  const current = await VideoModel.find({ courseId, deletedAt: null }).distinct('_id');
  const currentIds = new Set(current.map((id) => id.toString()));
  if (currentIds.size !== videoIds.length || videoIds.some((id) => !currentIds.has(id))) {
    throw invalidField('videoIds', 'must list every lesson of the course exactly once');
  }
  await VideoModel.bulkWrite(
    videoIds.map((id, index) => ({
      updateOne: {
        filter: { _id: new Types.ObjectId(id), courseId: new Types.ObjectId(courseId) },
        update: { $set: { position: index + 1 } },
      },
    })),
  );
}
