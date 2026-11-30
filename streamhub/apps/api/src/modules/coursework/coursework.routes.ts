import {
  agendaQuerySchema,
  createAssignmentBodySchema,
  gradeBodySchema,
  idParamsSchema,
  objectIdSchema,
  startFileUploadBodySchema,
  submitBodySchema,
  updateAssignmentBodySchema,
  type AgendaQuery,
  type CreateAssignmentBody,
  type GradeBody,
  type StartFileUploadBody,
  type SubmitBody,
  type UpdateAssignmentBody,
} from '@streamhub/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../common/http.ts';
import { requireAuth, requirePermission } from '../../middleware/authenticate.ts';
import { validate } from '../../middleware/validate.ts';
import { audit } from '../audit/audit.service.ts';
import type { CourseworkService } from './coursework.service.ts';

type IdParams = { params: { id: string } };
const courseParamsSchema = z.strictObject({ courseId: objectIdSchema });

/**
 * Assignments and submissions (ADR-054). Every route needs course:read
 * (students, teachers, admins; not supervisors); the service then decides
 * from the course whether the caller manages it or is enrolled in it.
 */
export function courseworkRouter(coursework: CourseworkService): Router {
  const router = Router();
  const member = [requireAuth, requirePermission('course:read')];
  const noStore = { 'Cache-Control': 'no-store' };

  router.get(
    '/users/me/agenda',
    ...member,
    validate({ query: agendaQuerySchema }),
    async (req, res) => {
      const { query } = res.locals.validated as { query: AgendaQuery };
      const items = await coursework.agenda(req.user!, new Date(query.from), new Date(query.to));
      res.set(noStore).json(ok(items));
    },
  );

  router.get(
    '/courses/:courseId/assignments',
    ...member,
    validate({ params: courseParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as { params: { courseId: string } };
      res.set(noStore).json(ok(await coursework.listForCourse(req.user!, params.courseId)));
    },
  );

  router.post(
    '/courses/:courseId/assignments',
    ...member,
    validate({ params: courseParamsSchema, body: createAssignmentBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as {
        params: { courseId: string };
        body: CreateAssignmentBody;
      };
      const dto = await coursework.create(req.user!, params.courseId, body);
      await audit(req, {
        action: 'assignment.created',
        targetType: 'assignment',
        targetId: dto.id,
      });
      res.status(201).json(ok(dto));
    },
  );

  router.get(
    '/assignments/:id',
    ...member,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as IdParams;
      res.set(noStore).json(ok(await coursework.get(req.user!, params.id)));
    },
  );

  router.patch(
    '/assignments/:id',
    ...member,
    validate({ params: idParamsSchema, body: updateAssignmentBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: UpdateAssignmentBody };
      const dto = await coursework.update(req.user!, params.id, body);
      await audit(req, {
        action: 'assignment.updated',
        targetType: 'assignment',
        targetId: params.id,
        details: { fields: Object.keys(body).join(','), status: dto.status },
      });
      res.json(ok(dto));
    },
  );

  router.delete(
    '/assignments/:id',
    ...member,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as IdParams;
      await coursework.remove(req.user!, params.id);
      await audit(req, {
        action: 'assignment.deleted',
        targetType: 'assignment',
        targetId: params.id,
      });
      res.status(204).end();
    },
  );

  router.post(
    '/assignments/:id/files',
    ...member,
    validate({ params: idParamsSchema, body: startFileUploadBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: StartFileUploadBody };
      res
        .status(201)
        .set(noStore)
        .json(ok(await coursework.startUpload(req.user!, params.id, body)));
    },
  );

  router.put(
    '/assignments/:id/submission',
    ...member,
    validate({ params: idParamsSchema, body: submitBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: SubmitBody };
      res.json(ok(await coursework.submit(req.user!, params.id, body)));
    },
  );

  router.get(
    '/assignments/:id/submissions',
    ...member,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as IdParams;
      res.set(noStore).json(ok(await coursework.listSubmissions(req.user!, params.id)));
    },
  );

  router.put(
    '/submissions/:id/grade',
    ...member,
    validate({ params: idParamsSchema, body: gradeBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: GradeBody };
      const dto = await coursework.grade(req.user!, params.id, body);
      await audit(req, {
        action: 'submission.graded',
        targetType: 'submission',
        targetId: params.id,
        details: { mark: body.mark },
      });
      res.json(ok(dto));
    },
  );

  router.get(
    '/coursework-files/:id/download',
    ...member,
    validate({ params: idParamsSchema }),
    async (req, res) => {
      const { params } = res.locals.validated as IdParams;
      res.set(noStore).json(ok(await coursework.download(req.user!, params.id)));
    },
  );

  return router;
}
