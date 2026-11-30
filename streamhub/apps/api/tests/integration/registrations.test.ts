import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryMailer, type MailMessage } from '../../src/infrastructure/mailer.ts';
import type { BotCheck } from '../../src/infrastructure/turnstile.ts';
import { AuditLogModel } from '../../src/modules/audit/audit.model.ts';
import { CourseModel } from '../../src/modules/courses/course.model.ts';
import { EnrolmentModel } from '../../src/modules/courses/enrolment.model.ts';
import { PackModel } from '../../src/modules/courses/pack.model.ts';
import { RegistrationModel } from '../../src/modules/registrations/registration.model.ts';
import { UserModel } from '../../src/modules/users/user.model.ts';
import {
  ORIGIN,
  PASSWORD,
  buildAuthApp,
  connectTestInfra,
  createCourse,
  createUser,
  disconnectTestInfra,
  login,
  resetTestData,
  testConfig,
} from './setup.ts';

let redis: Redis;
let app: ReturnType<typeof buildAuthApp>;
let sent: MailMessage[];

const config = testConfig({ AUTH_SIGNUP_APPROVAL: 'true', STAFF_EMAIL_DOMAIN: 'school.test' });

async function nextEmail(to: string, subject: RegExp, timeoutMs = 3000): Promise<MailMessage> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = sent.find((m) => m.to === to && subject.test(m.subject));
    if (found) {
      sent.splice(sent.indexOf(found), 1);
      return found;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `no email to ${to} matching ${subject}: ${sent.map((m) => m.subject).join(', ')}`,
      );
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}
const tokenFrom = (mail: MailMessage) => /#token=([A-Za-z0-9_-]{43})/.exec(mail.text)?.[1] ?? '';

beforeAll(async () => {
  redis = await connectTestInfra(config);
});
beforeEach(async () => {
  await resetTestData();
  const memory = createMemoryMailer();
  sent = memory.sent;
  app = buildAuthApp({ redis, config, mailer: memory.mailer });
});
afterAll(disconnectTestInfra);

const signup = (body: Record<string, unknown>) =>
  request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ORIGIN)
    .send({ email: 'pupil@gmail.test', password: PASSWORD, displayName: 'Pupil One', ...body });

async function verify(email: string) {
  const token = tokenFrom(await nextEmail(email, /Verify/));
  const res = await request(app)
    .post('/api/v1/auth/verify-email')
    .set('Origin', ORIGIN)
    .send({ token });
  expect(res.status).toBe(200);
}

async function supervisor() {
  await createUser({ email: 'sup@school.test', role: 'SUPERVISOR', displayName: 'Sup' });
  return login(app, 'sup@school.test');
}

describe('public catalogue and options', () => {
  it('lists active courses with teacher names and packs with only their active courses', async () => {
    await createUser({ email: 'teach@school.test', role: 'TEACHER', displayName: 'Ms Teach' });
    const maths = await createCourse({ title: 'Maths', teachers: ['teach@school.test'] });
    const old = await createCourse({ title: 'Old course' });
    await CourseModel.updateOne({ _id: old }, { $set: { status: 'ARCHIVED' } });
    await PackModel.create({ title: 'Leaving Cert', courseIds: [maths, old], createdBy: maths });
    await PackModel.create({ title: 'Empty', courseIds: [old], createdBy: maths });

    const res = await request(app).get('/api/v1/catalogue');
    expect(res.status).toBe(200);
    expect(res.body.data.courses).toEqual([
      expect.objectContaining({ title: 'Maths', teachers: ['Ms Teach'] }),
    ]);
    expect(JSON.stringify(res.body.data)).not.toContain('school.test');
    expect(res.body.data.packs).toEqual([
      expect.objectContaining({
        title: 'Leaving Cert',
        courses: [{ id: String(maths), title: 'Maths' }],
      }),
    ]);

    const options = await request(app).get('/api/v1/registrations/options');
    expect(options.body.data).toEqual({ open: true, approval: true, turnstileSiteKey: null });
  });
});

describe('student sign-up with approval', () => {
  it('needs a pack or a course, and only active ones', async () => {
    expect((await signup({})).status).toBe(400);
    const old = await createCourse({ title: 'Old' });
    await CourseModel.updateOne({ _id: old }, { $set: { status: 'ARCHIVED' } });
    const res = await signup({ courseIds: [String(old)] });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('courseIds');
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('keeps staff addresses for staff', async () => {
    const course = await createCourse();
    const res = await signup({ email: 'fake.head@school.test', courseIds: [String(course)] });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('email');
  });

  it('creates a PENDING account that cannot sign in until a supervisor approves', async () => {
    const maths = await createCourse({ title: 'Maths' });
    const irish = await createCourse({ title: 'Irish' });
    const pack = await PackModel.create({ title: 'Pack', courseIds: [irish], createdBy: maths });
    const res = await signup({ courseIds: [String(maths)], packId: String(pack._id) });
    expect(res.status).toBe(202);

    const user = await UserModel.findOne({ email: 'pupil@gmail.test' }).lean();
    expect(user).toMatchObject({ status: 'PENDING', role: 'STUDENT' });
    const mail = await nextEmail('pupil@gmail.test', /Verify/);
    expect(mail.text).toContain('a member of staff reviews your sign-up');
    sent.push(mail);

    const sup = await supervisor();
    const queue = await sup.agent.get('/api/v1/admin/registrations');
    expect(queue.status).toBe(200);
    expect(queue.body.data).toHaveLength(1);
    const item = queue.body.data[0];
    expect(item).toMatchObject({ kind: 'STUDENT', emailVerified: false, pack: { title: 'Pack' } });

    // Not before the student confirms their address.
    const early = await sup.agent
      .post(`/api/v1/admin/registrations/${item.id}/approve`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', sup.csrfToken)
      .send({});
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    await verify('pupil@gmail.test');
    const blocked = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'pupil@gmail.test', password: PASSWORD });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ACCOUNT_PENDING');

    const approved = await sup.agent
      .post(`/api/v1/admin/registrations/${item.id}/approve`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', sup.csrfToken)
      .send({});
    expect(approved.status).toBe(200);

    const again = await sup.agent
      .post(`/api/v1/admin/registrations/${item.id}/approve`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', sup.csrfToken)
      .send({});
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_REVIEWED');

    expect(await UserModel.findById(user!._id).lean()).toMatchObject({ status: 'ACTIVE' });
    const enrolled = await EnrolmentModel.find({ userId: user!._id }).lean();
    expect(enrolled.map((e) => String(e.courseId)).sort()).toEqual(
      [String(maths), String(irish)].sort(),
    );
    const welcome = await nextEmail('pupil@gmail.test', /approved/);
    expect(welcome.text).toContain('Maths');
    expect(await AuditLogModel.countDocuments({ action: 'registration.approved' })).toBe(1);

    const pupil = await login(app, 'pupil@gmail.test');
    const courses = await pupil.agent.get('/api/v1/courses');
    expect(courses.body.data).toHaveLength(2);
  });

  it('rejecting deletes the pending account, keeps the record and tells the student', async () => {
    const course = await createCourse();
    await signup({ courseIds: [String(course)] });
    const sup = await supervisor();
    const [item] = (await sup.agent.get('/api/v1/admin/registrations')).body.data;
    const res = await sup.agent
      .post(`/api/v1/admin/registrations/${item.id}/reject`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', sup.csrfToken)
      .send({ reason: 'Not a student of the school' });
    expect(res.status).toBe(200);
    expect(await UserModel.exists({ email: 'pupil@gmail.test' })).toBeNull();
    expect(await RegistrationModel.findById(item.id).lean()).toMatchObject({
      status: 'REJECTED',
      reason: 'Not a student of the school',
    });
    const mail = await nextEmail('pupil@gmail.test', /sign-up/);
    expect(mail.text).toContain('Not a student of the school');
    // The address is free again.
    expect((await signup({ courseIds: [String(course)] })).status).toBe(202);
    expect(await UserModel.countDocuments({ email: 'pupil@gmail.test' })).toBe(1);
  });

  it('supervisors cannot see teacher applications, courses or the user list', async () => {
    const sup = await supervisor();
    expect((await sup.agent.get('/api/v1/admin/registrations?kind=TEACHER')).status).toBe(403);
    expect((await sup.agent.get('/api/v1/admin/users')).status).toBe(403);
    expect((await sup.agent.get('/api/v1/courses')).status).toBe(403);
    expect((await sup.agent.get('/api/v1/admin/packs')).status).toBe(403);
  });

  it('students and teachers cannot open the queue', async () => {
    await createUser({ email: 'student@gmail.test' });
    const student = await login(app, 'student@gmail.test');
    expect((await student.agent.get('/api/v1/admin/registrations')).status).toBe(403);
  });
});

describe('teacher applications', () => {
  const apply = (body: Record<string, unknown> = {}) =>
    request(app)
      .post('/api/v1/teacher-applications')
      .set('Origin', ORIGIN)
      .send({ name: 'Ann Teacher', email: 'ann@gmail.test', subjects: 'Maths, Physics', ...body });

  it('the principal approves with a school address; the link goes to the personal one', async () => {
    expect((await apply()).status).toBe(202);
    await nextEmail('ann@gmail.test', /application/);
    // A second application while one is pending looks the same and is ignored.
    const second = await apply({ message: 'again' });
    expect(second.status).toBe(202);
    expect(await RegistrationModel.countDocuments({ kind: 'TEACHER' })).toBe(1);

    await createUser({ email: 'principal@school.test', role: 'ADMIN', displayName: 'Principal' });
    const admin = await login(app, 'principal@school.test');
    const [item] = (await admin.agent.get('/api/v1/admin/registrations?kind=TEACHER')).body.data;
    expect(item).toMatchObject({ name: 'Ann Teacher', subjects: 'Maths, Physics' });

    const approve = (loginEmail?: string) =>
      admin.agent
        .post(`/api/v1/admin/registrations/${item.id}/approve`)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', admin.csrfToken)
        .send(loginEmail ? { loginEmail } : {});
    expect((await approve()).status).toBe(400);
    const personal = await approve('ann@gmail.test');
    expect(personal.status).toBe(400);
    expect(personal.body.error.details[0].path).toBe('loginEmail');
    // A failed approval leaves the request in the queue.
    expect(await RegistrationModel.findById(item.id).lean()).toMatchObject({ status: 'PENDING' });

    expect((await approve('ann.teacher@school.test')).status).toBe(200);
    const teacher = await UserModel.findOne({ email: 'ann.teacher@school.test' }).lean();
    expect(teacher).toMatchObject({
      role: 'TEACHER',
      status: 'INVITED',
      contactEmail: 'ann@gmail.test',
    });

    const invite = await nextEmail('ann@gmail.test', /invited/);
    expect(invite.text).toContain('ann.teacher@school.test');
    expect(invite.text).not.toMatch(/password:/i);
    const token = tokenFrom(invite);
    const accept = await request(app)
      .post('/api/v1/auth/accept-invitation')
      .set('Origin', ORIGIN)
      .send({ token, password: PASSWORD });
    expect(accept.status).toBe(200);
    await login(app, 'ann.teacher@school.test');

    // Account emails keep going to the personal address.
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .set('Origin', ORIGIN)
      .send({ email: 'ann.teacher@school.test' });
    await nextEmail('ann@gmail.test', /password/i);
  });

  it('a rejected applicant hears back, with the reason', async () => {
    await apply();
    await createUser({ email: 'principal@school.test', role: 'ADMIN' });
    const admin = await login(app, 'principal@school.test');
    const [item] = (await admin.agent.get('/api/v1/admin/registrations?kind=TEACHER')).body.data;
    await admin.agent
      .post(`/api/v1/admin/registrations/${item.id}/reject`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'No vacancies' });
    expect((await nextEmail('ann@gmail.test', /Your application to teach/)).text).toContain(
      'No vacancies',
    );
  });

  it('a failed bot check stops the form before anything is stored', async () => {
    const memory = createMemoryMailer();
    const botCheck: BotCheck = (token) => Promise.resolve(token === 'good');
    const guarded = buildAuthApp({
      redis,
      config: testConfig({
        AUTH_SIGNUP_APPROVAL: 'true',
        TURNSTILE_SITE_KEY: 'site',
        TURNSTILE_SECRET_KEY: 'secret',
      }),
      mailer: memory.mailer,
      botCheck,
    });
    const res = await request(guarded)
      .post('/api/v1/teacher-applications')
      .set('Origin', ORIGIN)
      .send({ name: 'Bot', email: 'bot@gmail.test', subjects: 'Spam', turnstileToken: 'bad' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BOT_CHECK_FAILED');
    const course = await createCourse();
    const register = await request(guarded)
      .post('/api/v1/auth/register')
      .set('Origin', ORIGIN)
      .send({
        email: 'pupil@gmail.test',
        password: PASSWORD,
        displayName: 'Pupil',
        courseIds: [String(course)],
      });
    expect(register.status).toBe(400);
    expect(await RegistrationModel.countDocuments()).toBe(0);
    const options = await request(guarded).get('/api/v1/registrations/options');
    expect(options.body.data.turnstileSiteKey).toBe('site');
  });
});

describe('staff address rule for invitations and roles', () => {
  it('staff roles need the school domain, and a contact address receives the invitation', async () => {
    await createUser({ email: 'principal@school.test', role: 'ADMIN' });
    const admin = await login(app, 'principal@school.test');
    const invite = (body: Record<string, unknown>) =>
      admin.agent
        .post('/api/v1/admin/users')
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', admin.csrfToken)
        .send(body);
    expect(
      (await invite({ email: 'sup@gmail.test', displayName: 'Sup', role: 'SUPERVISOR' })).status,
    ).toBe(400);
    const ok = await invite({
      email: 'sup@school.test',
      displayName: 'Sup',
      role: 'SUPERVISOR',
      contactEmail: 'sup.home@gmail.test',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ contactEmail: 'sup.home@gmail.test', role: 'SUPERVISOR' });
    await nextEmail('sup.home@gmail.test', /invited/);

    await createUser({ email: 'kid@gmail.test' });
    const kid = await UserModel.findOne({ email: 'kid@gmail.test' }).lean();
    const promote = await admin.agent
      .patch(`/api/v1/admin/users/${String(kid!._id)}`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ role: 'TEACHER' });
    expect(promote.status).toBe(400);
  });
});

describe('packs', () => {
  it('admins create, change and archive packs; archived packs leave the catalogue', async () => {
    await createUser({ email: 'principal@school.test', role: 'ADMIN' });
    const admin = await login(app, 'principal@school.test');
    const course = await createCourse({ title: 'Maths' });
    const created = await admin.agent
      .post('/api/v1/admin/packs')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ title: 'Junior Cycle', courseIds: [String(course), String(course)] });
    expect(created.status).toBe(201);
    expect(created.body.data.courses).toHaveLength(1);
    const missing = await admin.agent
      .post('/api/v1/admin/packs')
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ title: 'Ghost', courseIds: ['0123456789abcdef01234567'] });
    expect(missing.status).toBe(400);

    expect((await request(app).get('/api/v1/catalogue')).body.data.packs).toHaveLength(1);
    const archived = await admin.agent
      .patch(`/api/v1/admin/packs/${created.body.data.id}`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ status: 'ARCHIVED' });
    expect(archived.status).toBe(200);
    expect((await request(app).get('/api/v1/catalogue')).body.data.packs).toHaveLength(0);
  });
});

describe('teacher contact on the course page', () => {
  it('enrolled students see their teachers’ school addresses', async () => {
    await createUser({ email: 'teach@school.test', role: 'TEACHER', displayName: 'Ms Teach' });
    await createUser({ email: 'student@gmail.test' });
    const course = await createCourse({
      teachers: ['teach@school.test'],
      students: ['student@gmail.test'],
    });
    const student = await login(app, 'student@gmail.test');
    const res = await student.agent.get(`/api/v1/courses/${String(course)}`);
    expect(res.status).toBe(200);
    expect(res.body.data.teacherContacts).toEqual([
      expect.objectContaining({ displayName: 'Ms Teach', email: 'teach@school.test' }),
    ]);
  });
});
