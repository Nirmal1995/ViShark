import { can } from '@streamhub/shared';
import mongoose, { Types } from 'mongoose';
import type { AuthenticatedUser } from '../../middleware/authenticate.ts';
import { CourseModel } from './course.model.ts';
import { EnrolmentModel } from './enrolment.model.ts';

/**
 * Who may see which course (ADR-049). The one place these rules live: the
 * catalogue, lesson pages, playback, history, favourites and the lesson
 * management routes all ask here.
 *
 *  - Administrators (`video:manage`): every course and video.
 *  - Teachers (`lesson:manage-own`): the active courses they teach, as
 *    managers; plus any they are enrolled in, as viewers.
 *  - Students: the active courses they are enrolled in.
 *
 * Videos outside any course (from before courses existed) are visible to
 * administrators only.
 */
export type CourseScope = 'all' | Types.ObjectId[];

type Who = Pick<AuthenticatedUser, '_id' | 'role'>;

export const isAdministrator = (user: Who) => can(user.role, 'video:manage');

/** Courses whose published lessons the user may watch. */
export async function watchableCourses(user: Who): Promise<CourseScope> {
  if (isAdministrator(user)) return 'all';
  const [enrolled, taught] = await Promise.all([
    EnrolmentModel.find({ userId: user._id }).distinct('courseId'),
    can(user.role, 'lesson:manage-own')
      ? CourseModel.find({ teacherIds: user._id }).distinct('_id')
      : Promise.resolve([] as Types.ObjectId[]),
  ]);
  const candidates = [...enrolled, ...taught];
  if (candidates.length === 0) return [];
  return CourseModel.find({
    _id: mongoose.trusted({ $in: candidates }),
    status: 'ACTIVE',
  }).distinct('_id');
}

/** Filter for videos (or a $lookup on videos) limited to a scope. */
export function videosInScope(scope: CourseScope): Record<string, unknown> {
  return scope === 'all' ? {} : { courseId: mongoose.trusted({ $in: scope }) };
}

export function inScope(scope: CourseScope, courseId: Types.ObjectId | null | undefined): boolean {
  if (scope === 'all') return true;
  return Boolean(courseId && scope.some((id) => id.equals(courseId)));
}

/** True if the user manages this course's lessons: an administrator, or one of its teachers. */
export async function managesCourse(
  user: Who,
  courseId: Types.ObjectId | string | null | undefined,
): Promise<boolean> {
  if (isAdministrator(user)) return true;
  if (!courseId || !can(user.role, 'lesson:manage-own')) return false;
  return Boolean(
    await CourseModel.exists({
      _id: new Types.ObjectId(courseId.toString()),
      teacherIds: user._id,
      status: 'ACTIVE',
    }),
  );
}
