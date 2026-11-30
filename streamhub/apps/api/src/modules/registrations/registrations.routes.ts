import {
  approveRegistrationBodySchema,
  createPackBodySchema,
  idParamsSchema,
  registrationsQuerySchema,
  rejectRegistrationBodySchema,
  teacherApplicationBodySchema,
  updatePackBodySchema,
  type ApproveRegistrationBody,
  type CreatePackBody,
  type RegistrationOptionsDto,
  type RegistrationsQuery,
  type RejectRegistrationBody,
  type TeacherApplicationBody,
  type UpdatePackBody,
} from '@streamhub/contracts';
import { Router } from 'express';
import type { Redis } from 'ioredis';
import mongoose from 'mongoose';
import { AppError, invalidField, notFound } from '../../common/errors.ts';
import { ok } from '../../common/http.ts';
import type { BotCheck } from '../../infrastructure/turnstile.ts';
import { requireAuth, requirePermission } from '../../middleware/authenticate.ts';
import { rateLimit } from '../../middleware/rate-limit.ts';
import { validate } from '../../middleware/validate.ts';
import { audit } from '../audit/audit.service.ts';
import { CourseModel } from '../courses/course.model.ts';
import { PackModel, type Pack } from '../courses/pack.model.ts';
import type { RegistrationService } from './registrations.service.ts';

type IdParams = { params: { id: string } };

const idsIn = (values: readonly unknown[]) => mongoose.trusted({ $in: values }) as never;

export const botCheckFailed = () =>
  new AppError(400, 'BOT_CHECK_FAILED', 'Please complete the "verify you are human" check');

/** Signed-out endpoints: the catalogue, the sign-up options and teacher applications. */
export function publicRegistrationRouter(deps: {
  registrations: RegistrationService;
  botCheck: BotCheck;
  redis: Redis;
  options: RegistrationOptionsDto;
  limits: { ipLimit: number; ipWindowSeconds: number };
}): Router {
  const router = Router();

  router.get('/catalogue', async (_req, res) => {
    res
      .set('Cache-Control', 'public, max-age=60')
      .json(ok(await deps.registrations.publicCatalogue()));
  });

  router.get('/registrations/options', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(ok(deps.options));
  });

  router.post(
    '/teacher-applications',
    rateLimit({
      redis: deps.redis,
      name: 'teacher-application',
      limit: deps.limits.ipLimit,
      windowSeconds: deps.limits.ipWindowSeconds,
    }),
    validate({ body: teacherApplicationBodySchema }),
    async (req, res) => {
      const { body } = res.locals.validated as { body: TeacherApplicationBody };
      if (!(await deps.botCheck(body.turnstileToken, req.ip))) throw botCheckFailed();
      await deps.registrations.applyAsTeacher(body);
      res
        .status(202)
        .json(ok({ message: 'Thank you. If your application is approved, we will email you.' }));
    },
  );

  return router;
}

/** Review queues: supervisors and admins for students, admins for teachers. */
export function adminRegistrationsRouter(deps: { registrations: RegistrationService }): Router {
  const router = Router();
  const reviewer = [requireAuth, requirePermission('registration:review')];

  router.get(
    '/registrations',
    ...reviewer,
    validate({ query: registrationsQuerySchema }),
    async (req, res) => {
      const { query } = res.locals.validated as { query: RegistrationsQuery };
      const page = await deps.registrations.list(req.user!, query);
      res.set('Cache-Control', 'no-store').json(ok(page.items, page.meta));
    },
  );

  router.post(
    '/registrations/:id/approve',
    ...reviewer,
    validate({ params: idParamsSchema, body: approveRegistrationBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: ApproveRegistrationBody };
      const result = await deps.registrations.approve(req.user!, params.id, body);
      await audit(req, {
        action: 'registration.approved',
        targetType: 'user',
        targetId: result.userId,
        details: { kind: result.kind, registrationId: params.id },
      });
      res.json(ok({ message: 'Approved.' }));
    },
  );

  router.post(
    '/registrations/:id/reject',
    ...reviewer,
    validate({ params: idParamsSchema, body: rejectRegistrationBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: RejectRegistrationBody };
      const result = await deps.registrations.reject(req.user!, params.id, body.reason);
      await audit(req, {
        action: 'registration.rejected',
        targetType: 'registration',
        targetId: params.id,
        details: { kind: result.kind },
      });
      res.json(ok({ message: 'Rejected.' }));
    },
  );

  return router;
}

async function assertCourses(courseIds: string[]): Promise<void> {
  const unique = [...new Set(courseIds)];
  if ((await CourseModel.countDocuments({ _id: idsIn(unique) })) !== unique.length) {
    throw invalidField('courseIds', 'one or more courses do not exist');
  }
}

/** Packs are managed by administrators (course:manage). */
export function adminPacksRouter(deps: { registrations: RegistrationService }): Router {
  const router = Router();
  const manage = [requireAuth, requirePermission('course:manage')];

  router.get('/packs', ...manage, async (_req, res) => {
    const packs = await PackModel.find().sort({ status: 1, title: 1 }).limit(200).lean<Pack[]>();
    res.set('Cache-Control', 'no-store').json(ok(await deps.registrations.packDtos(packs, false)));
  });

  router.post('/packs', ...manage, validate({ body: createPackBodySchema }), async (req, res) => {
    const { body } = res.locals.validated as { body: CreatePackBody };
    await assertCourses(body.courseIds);
    const pack = await PackModel.create({
      ...body,
      courseIds: [...new Set(body.courseIds)],
      createdBy: req.user!._id,
    });
    await audit(req, { action: 'pack.created', targetType: 'pack', targetId: pack._id });
    const [dto] = await deps.registrations.packDtos([pack.toObject()], false);
    res.status(201).json(ok(dto));
  });

  router.patch(
    '/packs/:id',
    ...manage,
    validate({ params: idParamsSchema, body: updatePackBodySchema }),
    async (req, res) => {
      const { params, body } = res.locals.validated as IdParams & { body: UpdatePackBody };
      if (body.courseIds) await assertCourses(body.courseIds);
      // Explicit field list: the creator cannot be changed here.
      const update: Partial<Pick<Pack, 'title' | 'description' | 'status'>> & {
        courseIds?: string[];
      } = {};
      if (body.title !== undefined) update.title = body.title;
      if (body.description !== undefined) update.description = body.description;
      if (body.status !== undefined) update.status = body.status;
      if (body.courseIds) update.courseIds = [...new Set(body.courseIds)];
      const pack = await PackModel.findByIdAndUpdate(
        params.id,
        { $set: update },
        { returnDocument: 'after' },
      ).lean<Pack>();
      if (!pack) throw notFound();
      await audit(req, {
        action: 'pack.updated',
        targetType: 'pack',
        targetId: pack._id,
        details: { fields: Object.keys(update).join(',') },
      });
      const [dto] = await deps.registrations.packDtos([pack], false);
      res.json(ok(dto));
    },
  );

  return router;
}
