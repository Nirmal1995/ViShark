import {
  coursesQuerySchema,
  createCourseBodySchema,
  createLessonBodySchema,
  enrolmentParamsSchema,
  enrolStudentsBodySchema,
  idParamsSchema,
  paginationQuerySchema,
  reorderLessonsBodySchema,
  setCourseTeachersBodySchema,
  updateCourseBodySchema,
  type CoursesQuery,
  type CreateCourseBody,
  type CreateLessonBody,
  type EnrolStudentsBody,
  type PaginationQuery,
  type ReorderLessonsBody,
  type SetCourseTeachersBody,
  type UpdateCourseBody,
} from '@streamhub/contracts';
import { can } from '@streamhub/shared';
import { Router, type RequestHandler } from 'express';
import { forbidden, notFound } from '../../common/errors.ts';
import { ok } from '../../common/http.ts';
import { requireAuth, requirePermission } from '../../middleware/authenticate.ts';
import { validate } from '../../middleware/validate.ts';
import { audit } from '../audit/audit.service.ts';
import { managesCourse } from './course-access.ts';
import * as courses from './courses.service.ts';

type IdParams = { params: { id: string } };

/**
 * Administrators, or a teacher of the course in :id (ADR-049). Without a
 * management permission: 403; a teacher of another course: 404.
 */
const requireCourseManager: RequestHandler = async (req, res, next) => {
  try {
    const user = req.user!;
    if (!can(user.role, 'course:manage') && !can(user.role, 'lesson:manage-own')) {
      next(forbidden('You do not have permission to do this'));
      return;
    }
    const { params } = res.locals.validated as IdParams;
    next((await managesCourse(user, params.id)) ? undefined : notFound());
  } catch (err) {
    next(err);
  }
};

/**
 * /courses: the signed-in user's courses (all courses for administrators),
 * course pages with their lessons, and course administration. Creating
 * courses, assigning teachers and enrolling students is for administrators;
 * a course's teachers add and order its lessons and see who is enrolled.
 */
export function coursesRouter(): Router {
  const router = Router();
  const admin = [requireAuth, requirePermission('course:manage')];

  router.get(
    '/',
    requireAuth,
    requirePermission('course:read'),
    validate({ query: coursesQuerySchema }),
    async (req, res) => {
      const { query } = res.locals.validated as { query: CoursesQuery };
      const { items, meta } = await courses.listCourses(req.user!, query);
      res.set('Cache-Control', 'private, no-store').json(ok(items, meta));
    },
  );

  router.post('/', ...admin, validate({ body: createCourseBodySchema }), async (req, res) => {
    const { body } = res.locals.validated as { body: CreateCourseBody };
    const course = await courses.createCourse(req.user!._id, body);
    await audit(req, {
      action: 'course.created',
      targetType: 'course',
      targetId: course.id,
      details: { title: course.title },
    });
    res.status(201).json(ok(course));
  });

  router.get(
    '/:id',
    requireAuth,
    requirePermission('course:read'),
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as IdParams;
      res
        .set('Cache-Control', 'private, no-store')
        .json(ok(await courses.getCourse(req.user!, params.id)));
    },
  );

  router.patch(
    '/:id',
    ...admin,
    validate({ params: idParamsSchema, body: updateCourseBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: UpdateCourseBody };
      const { course, changed } = await courses.updateCourse(req.user!, params.id, body);
      await audit(req, {
        action: 'course.updated',
        targetType: 'course',
        targetId: params.id,
        details: { fields: changed.join(',') },
      });
      res.json(ok(course));
    },
  );

  router.put(
    '/:id/teachers',
    ...admin,
    validate({ params: idParamsSchema, body: setCourseTeachersBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: SetCourseTeachersBody };
      const course = await courses.setTeachers(req.user!, params.id, body.teacherIds);
      await audit(req, {
        action: 'course.teachers_set',
        targetType: 'course',
        targetId: params.id,
        details: { teachers: body.teacherIds.join(',') },
      });
      res.json(ok(course));
    },
  );

  router.get(
    '/:id/enrolments',
    requireAuth,
    validate({ params: idParamsSchema, query: paginationQuerySchema }),
    requireCourseManager,
    async (_req, res) => {
      const { params, query } = res.locals.validated as IdParams & { query: PaginationQuery };
      const { items, meta } = await courses.listEnrolments(params.id, query);
      res.set('Cache-Control', 'private, no-store').json(ok(items, meta));
    },
  );

  router.post(
    '/:id/enrolments',
    ...admin,
    validate({ params: idParamsSchema, body: enrolStudentsBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: EnrolStudentsBody };
      const result = await courses.enrol(req.user!._id, params.id, body.userIds);
      await audit(req, {
        action: 'course.enrolled',
        targetType: 'course',
        targetId: params.id,
        details: { users: body.userIds.join(','), added: result.added },
      });
      res.json(ok(result));
    },
  );

  router.delete(
    '/:id/enrolments/:userId',
    ...admin,
    validate({ params: enrolmentParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as { params: { id: string; userId: string } };
      await courses.unenrol(params.id, params.userId);
      await audit(req, {
        action: 'course.unenrolled',
        targetType: 'course',
        targetId: params.id,
        details: { user: params.userId },
      });
      res.status(204).end();
    },
  );

  router.post(
    '/:id/lessons',
    requireAuth,
    validate({ params: idParamsSchema, body: createLessonBodySchema }),
    requireCourseManager,
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: CreateLessonBody };
      const lesson = await courses.createLesson(req.user!._id, params.id, body);
      await audit(req, {
        action: 'video.created',
        targetType: 'video',
        targetId: lesson.id,
        details: { title: lesson.title, course: params.id },
      });
      res.status(201).json(ok(lesson));
    },
  );

  router.put(
    '/:id/lessons/order',
    requireAuth,
    validate({ params: idParamsSchema, body: reorderLessonsBodySchema }),
    requireCourseManager,
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: ReorderLessonsBody };
      await courses.reorderLessons(params.id, body.videoIds);
      await audit(req, {
        action: 'course.lessons_reordered',
        targetType: 'course',
        targetId: params.id,
      });
      res.json(ok(await courses.getCourse(req.user!, params.id)));
    },
  );

  return router;
}
