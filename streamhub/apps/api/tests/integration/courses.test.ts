import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditLogModel } from '../../src/modules/audit/audit.model.ts';
import { UserModel } from '../../src/modules/users/user.model.ts';
import { changeProcessing } from '../../src/modules/videos/videos.service.ts';
import {
  ORIGIN,
  buildAuthApp,
  connectTestInfra,
  createUser,
  disconnectTestInfra,
  login,
  resetTestData,
  testConfig,
} from './setup.ts';

/**
 * ADR-049: administrators create courses, assign teachers and enrol
 * students; teachers add, upload, order and publish their courses' lessons;
 * students see only the courses they are enrolled in. Everything outside a
 * user's courses is a 404.
 */

const config = testConfig({ UPLOAD_PART_SIZE_BYTES: String(5 * 1024 * 1024) });
let redis: Redis;
let app: ReturnType<typeof buildAuthApp>;
type Session = Awaited<ReturnType<typeof login>>;
let admin: Session;
let teacher: Session;
let otherTeacher: Session;
let student: Session;
let outsider: Session;
const ids: Record<string, string> = {};

const api = (s: Session) => ({
  get: (path: string) => s.agent.get(`/api/v1${path}`),
  send: (method: 'post' | 'put' | 'patch' | 'delete', path: string, body: object = {}) =>
    s.agent[method](`/api/v1${path}`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', s.csrfToken)
      .send(body),
});

beforeAll(async () => {
  redis = await connectTestInfra(config);
});
beforeEach(async () => {
  await resetTestData();
  app = buildAuthApp({ redis, config });
  const people = [
    ['admin@example.com', 'ADMIN', 'Admin'],
    ['teacher@example.com', 'TEACHER', 'Ms Kelly'],
    ['other-teacher@example.com', 'TEACHER', 'Mr Walsh'],
    ['student@example.com', 'STUDENT', 'Aoife'],
    ['outsider@example.com', 'STUDENT', 'Cian'],
  ] as const;
  for (const [email, role, displayName] of people) {
    const user = await createUser({ email, role, displayName });
    ids[email] = user._id.toString();
  }
  admin = await login(app, 'admin@example.com');
  teacher = await login(app, 'teacher@example.com');
  otherTeacher = await login(app, 'other-teacher@example.com');
  student = await login(app, 'student@example.com');
  outsider = await login(app, 'outsider@example.com');
});
afterAll(disconnectTestInfra);

/** A course taught by Ms Kelly with Aoife enrolled, through the admin API. */
async function biologyCourse() {
  const subject = await api(admin).send('post', '/categories', { name: 'Biology' });
  const created = await api(admin).send('post', '/courses', {
    title: 'Leaving Cert Biology',
    subjectId: subject.body.data.id,
    level: 'HIGHER',
  });
  expect(created.status).toBe(201);
  const courseId = created.body.data.id as string;
  const teachers = await api(admin).send('put', `/courses/${courseId}/teachers`, {
    teacherIds: [ids['teacher@example.com']],
  });
  expect(teachers.status).toBe(200);
  const enrolled = await api(admin).send('post', `/courses/${courseId}/enrolments`, {
    userIds: [ids['student@example.com']],
  });
  expect(enrolled.body.data).toEqual({ added: 1 });
  return courseId;
}

function mp4File(size = 4096): Buffer {
  const file = Buffer.alloc(size, 3);
  Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]).copy(file);
  return file;
}

/** The teacher's whole flow for one lesson: create, upload, (worker) READY. */
async function readyLesson(s: Session, courseId: string, title: string) {
  const created = await api(s).send('post', `/courses/${courseId}/lessons`, { title });
  expect(created.status).toBe(201);
  const id = created.body.data.id as string;
  const file = mp4File();
  const started = await api(s).send('post', `/admin/videos/${id}/upload`, {
    sizeBytes: file.length,
    mimeType: 'video/mp4',
  });
  expect(started.status).toBe(201);
  const put = await fetch(started.body.data.parts[0].url, { method: 'PUT', body: file });
  const done = await api(s).send('post', `/admin/videos/${id}/upload/complete`, {
    parts: [{ partNumber: 1, etag: put.headers.get('etag') }],
  });
  expect(done.status).toBe(200);
  await changeProcessing(id, 'PROCESSING');
  await changeProcessing(id, 'READY');
  return { id, position: created.body.data.position as number };
}

describe('course administration', () => {
  it('administrators create courses, assign teachers and enrol students; all audited', async () => {
    const courseId = await biologyCourse();
    const course = await api(admin).get(`/courses/${courseId}`);
    expect(course.body.data).toMatchObject({
      title: 'Leaving Cert Biology',
      level: 'HIGHER',
      status: 'ACTIVE',
      subject: { name: 'Biology', slug: 'biology' },
      teachers: [{ id: ids['teacher@example.com'], displayName: 'Ms Kelly' }],
      lessonCount: 0,
      access: 'ADMIN',
      lessons: [],
    });

    // Enrolling again changes nothing.
    const again = await api(admin).send('post', `/courses/${courseId}/enrolments`, {
      userIds: [ids['student@example.com']],
    });
    expect(again.body.data).toEqual({ added: 0 });

    const roster = await api(admin).get(`/courses/${courseId}/enrolments`);
    expect(roster.body.data).toMatchObject([
      { userId: ids['student@example.com'], displayName: 'Aoife', status: 'ACTIVE' },
    ]);

    const actions = (await AuditLogModel.find().lean()).map((l) => l.action);
    expect(actions).toEqual(
      expect.arrayContaining(['course.created', 'course.teachers_set', 'course.enrolled']),
    );
  });

  it('checks roles: only teachers teach, only students are enrolled, subjects must exist', async () => {
    const courseId = await biologyCourse();
    const notTeacher = await api(admin).send('put', `/courses/${courseId}/teachers`, {
      teacherIds: [ids['student@example.com']],
    });
    expect(notTeacher.status).toBe(400);
    const notStudent = await api(admin).send('post', `/courses/${courseId}/enrolments`, {
      userIds: [ids['teacher@example.com']],
    });
    expect(notStudent.status).toBe(400);
    const badSubject = await api(admin).send('post', '/courses', {
      title: 'Ghost course',
      subjectId: '6730c2f4a1b2c3d4e5f60718',
    });
    expect(badSubject.status).toBe(400);
    const repeated = await api(admin).send('post', `/courses/${courseId}/enrolments`, {
      userIds: [ids['student@example.com'], ids['student@example.com']],
    });
    expect(repeated.status).toBe(400);
  });

  it('teachers and students cannot administer courses', async () => {
    const courseId = await biologyCourse();
    for (const s of [teacher, student]) {
      expect((await api(s).send('post', '/courses', { title: 'Mine now' })).status).toBe(403);
      expect(
        (await api(s).send('patch', `/courses/${courseId}`, { title: 'Renamed' })).status,
      ).toBe(403);
      const enrol = await api(s).send('post', `/courses/${courseId}/enrolments`, {
        userIds: [ids['outsider@example.com']],
      });
      expect(enrol.status).toBe(403);
    }
    // Teachers see who is enrolled in their own course, not in others.
    expect((await api(teacher).get(`/courses/${courseId}/enrolments`)).status).toBe(200);
    expect((await api(otherTeacher).get(`/courses/${courseId}/enrolments`)).status).toBe(404);
    expect((await api(student).get(`/courses/${courseId}/enrolments`)).status).toBe(403);
    expect((await request(app).get('/api/v1/courses')).status).toBe(401);
  });
});

describe('who sees which course', () => {
  it('students list and open only the courses they are enrolled in', async () => {
    const courseId = await biologyCourse();
    const mine = await api(student).get('/courses');
    expect(mine.body.data).toMatchObject([{ id: courseId, access: 'STUDENT' }]);
    expect((await api(outsider).get('/courses')).body.data).toEqual([]);
    expect((await api(outsider).get(`/courses/${courseId}`)).status).toBe(404);

    const taught = await api(teacher).get('/courses');
    expect(taught.body.data).toMatchObject([{ id: courseId, access: 'TEACHER' }]);
    expect((await api(otherTeacher).get('/courses')).body.data).toEqual([]);
    expect((await api(admin).get('/courses')).body.meta.total).toBe(1);
  });

  it('an archived course disappears for students and teachers, not for administrators', async () => {
    const courseId = await biologyCourse();
    await api(admin).send('patch', `/courses/${courseId}`, { status: 'ARCHIVED' });
    expect((await api(student).get(`/courses/${courseId}`)).status).toBe(404);
    expect((await api(teacher).get(`/courses/${courseId}`)).status).toBe(404);
    expect((await api(admin).get(`/courses/${courseId}`)).body.data.status).toBe('ARCHIVED');
  });

  it('removing an enrolment removes access at once', async () => {
    const courseId = await biologyCourse();
    const removed = await api(admin).send(
      'delete',
      `/courses/${courseId}/enrolments/${ids['student@example.com']}`,
    );
    expect(removed.status).toBe(204);
    expect((await api(student).get(`/courses/${courseId}`)).status).toBe(404);
    const missing = await api(admin).send(
      'delete',
      `/courses/${courseId}/enrolments/${ids['student@example.com']}`,
    );
    expect(missing.status).toBe(404);
  });
});

describe('lessons', () => {
  it('a teacher creates, uploads, previews and publishes; then enrolled students watch', async () => {
    const courseId = await biologyCourse();
    const first = await readyLesson(teacher, courseId, 'Cell structure');
    const second = await readyLesson(teacher, courseId, 'Photosynthesis');
    expect([first.position, second.position]).toEqual([1, 2]);

    // Drafts: the teacher previews, students see nothing yet.
    const preview = await api(teacher).get(`/videos/${first.id}/playback`);
    expect(preview.body.data.preview).toBe(true);
    expect((await api(student).get(`/videos/${first.id}/playback`)).status).toBe(404);
    expect((await api(student).get(`/courses/${courseId}`)).body.data.lessons).toEqual([]);

    const published = await api(teacher).send('post', `/videos/${first.id}/publish`);
    expect(published.status).toBe(200);

    const page = await api(student).get(`/courses/${courseId}`);
    expect(page.body.data.lessonCount).toBe(1);
    expect(page.body.data.lessons).toMatchObject([
      { id: first.id, title: 'Cell structure', position: 1, courseId },
    ]);
    expect(page.body.data.lessons[0].publicationStatus).toBeUndefined();

    const managed = await api(teacher).get(`/courses/${courseId}`);
    expect(managed.body.data.lessons).toMatchObject([
      { id: first.id, publicationStatus: 'PUBLISHED', processingStatus: 'READY' },
      { id: second.id, publicationStatus: 'DRAFT', processingStatus: 'READY' },
    ]);

    const play = await api(student).get(`/videos/${first.id}/playback`);
    expect(play.status).toBe(200);
    expect(play.body.data.preview).toBe(false);
    const catalogue = await api(student).get('/videos');
    expect(catalogue.body.data.map((v: { id: string }) => v.id)).toEqual([first.id]);

    // Not enrolled: nothing, everywhere.
    expect((await api(outsider).get(`/videos/${first.id}/playback`)).status).toBe(404);
    expect((await api(outsider).get(`/videos/${first.id}`)).status).toBe(404);
    expect((await api(outsider).get('/videos')).body.data).toEqual([]);
    expect((await api(outsider).send('put', `/videos/${first.id}/favourite`)).status).toBe(404);
  });

  it('teachers manage only their own courses’ lessons', async () => {
    const courseId = await biologyCourse();
    const { id } = await readyLesson(teacher, courseId, 'Cell structure');

    const create = await api(otherTeacher).send('post', `/courses/${courseId}/lessons`, {
      title: 'Not mine',
    });
    expect(create.status).toBe(404);
    expect((await api(otherTeacher).send('post', `/videos/${id}/publish`)).status).toBe(404);
    expect((await api(otherTeacher).send('patch', `/videos/${id}`, { title: 'X' })).status).toBe(
      404,
    );
    const upload = await api(otherTeacher).send('post', `/admin/videos/${id}/upload`, {
      sizeBytes: 4096,
      mimeType: 'video/mp4',
    });
    expect(upload.status).toBe(404);

    // Students have no management permission at all.
    expect(
      (await api(student).send('post', `/courses/${courseId}/lessons`, { title: 'X' })).status,
    ).toBe(403);
    expect((await api(student).send('post', `/videos/${id}/publish`)).status).toBe(403);

    // Videos outside courses and the full video list stay with administrators.
    expect((await api(teacher).send('post', '/videos', { title: 'Loose video' })).status).toBe(403);
    expect((await api(teacher).get('/admin/videos')).status).toBe(403);
    const loose = await api(admin).send('post', '/videos', { title: 'Loose video' });
    expect(
      (await api(teacher).send('patch', `/videos/${loose.body.data.id}`, { title: 'Y' })).status,
    ).toBe(404);

    // A teacher can edit and delete their own lesson.
    expect((await api(teacher).send('patch', `/videos/${id}`, { title: 'Cells' })).status).toBe(
      200,
    );
    expect((await api(teacher).send('delete', `/videos/${id}`)).status).toBe(204);
  });

  it('reorders lessons, but only with the complete list', async () => {
    const courseId = await biologyCourse();
    const a = await api(teacher).send('post', `/courses/${courseId}/lessons`, { title: 'A' });
    const b = await api(teacher).send('post', `/courses/${courseId}/lessons`, { title: 'B' });
    const c = await api(teacher).send('post', `/courses/${courseId}/lessons`, { title: 'C' });
    const [ida, idb, idc] = [a, b, c].map((r) => r.body.data.id as string);

    const partial = await api(teacher).send('put', `/courses/${courseId}/lessons/order`, {
      videoIds: [idc, ida],
    });
    expect(partial.status).toBe(400);

    const res = await api(teacher).send('put', `/courses/${courseId}/lessons/order`, {
      videoIds: [idc, ida, idb],
    });
    expect(res.status).toBe(200);
    expect(
      res.body.data.lessons.map((l: { title: string; position: number }) => [l.title, l.position]),
    ).toEqual([
      ['C', 1],
      ['A', 2],
      ['B', 3],
    ]);
  });

  it('a student who leaves the course loses its lessons from history and favourites', async () => {
    const courseId = await biologyCourse();
    const { id } = await readyLesson(teacher, courseId, 'Cell structure');
    await api(teacher).send('post', `/videos/${id}/publish`);

    expect(
      (await api(student).send('put', `/videos/${id}/progress`, { positionSeconds: 5 })).status,
    ).toBe(204);
    expect((await api(student).send('put', `/videos/${id}/favourite`)).status).toBe(204);
    expect((await api(student).get('/users/me/history')).body.data).toHaveLength(1);
    expect((await api(student).get('/users/me/favourites')).body.data).toHaveLength(1);

    await api(admin).send(
      'delete',
      `/courses/${courseId}/enrolments/${ids['student@example.com']}`,
    );
    expect((await api(student).get('/users/me/history')).body.data).toEqual([]);
    expect((await api(student).get('/users/me/favourites')).body.data).toEqual([]);
    expect((await api(student).get(`/videos/${id}/playback`)).status).toBe(404);
  });

  it('a teacher whose role is removed loses management at once', async () => {
    const courseId = await biologyCourse();
    await UserModel.updateOne({ _id: ids['teacher@example.com'] }, { $set: { role: 'STUDENT' } });
    const res = await api(teacher).send('post', `/courses/${courseId}/lessons`, { title: 'Late' });
    expect(res.status).toBe(403);
  });
});
