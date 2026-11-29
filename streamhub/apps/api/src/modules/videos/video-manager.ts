import { can } from '@streamhub/shared';
import type { RequestHandler } from 'express';
import { forbidden, notFound } from '../../common/errors.ts';
import { managesCourse } from '../courses/course-access.ts';
import { VideoModel } from './video.model.ts';

/**
 * Guards routes that change one video (/videos/:id and its upload): an
 * administrator, or a teacher of the course the video belongs to (ADR-049).
 * Anyone without a management permission gets 403; a teacher asking about
 * another course's video gets 404, so they learn nothing about it. Runs after
 * requireAuth and after the :id parameter is validated.
 */
export const requireVideoManager: RequestHandler = async (req, res, next) => {
  try {
    const user = req.user!;
    if (!can(user.role, 'video:manage') && !can(user.role, 'lesson:manage-own')) {
      next(forbidden('You do not have permission to do this'));
      return;
    }
    const { params } = res.locals.validated as { params: { id: string } };
    const video = await VideoModel.findOne({ _id: params.id, deletedAt: null })
      .select('courseId')
      .lean();
    next(video && (await managesCourse(user, video.courseId)) ? undefined : notFound());
  } catch (err) {
    next(err);
  }
};
