import { PutObjectTaggingCommand } from '@aws-sdk/client-s3';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryMailer, type MailMessage } from '../../src/infrastructure/mailer.ts';
import { createS3Client } from '../../src/infrastructure/storage.ts';
import {
  CourseworkFileModel,
  SubmissionModel,
} from '../../src/modules/coursework/coursework.models.ts';
import {
  ORIGIN,
  buildAuthApp,
  connectTestInfra,
  createCourse,
  createUser,
  disconnectTestInfra,
  login,
  resetTestData,
  testConfig,
  testStorage,
} from './setup.ts';

let redis: Redis;
let app: ReturnType<typeof buildAuthApp>;
let sent: MailMessage[];
let courseId: string;

type Session = Awaited<ReturnType<typeof login>>;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

beforeAll(async () => {
  redis = await connectTestInfra();
});
beforeEach(async () => {
  await resetTestData();
  const memory = createMemoryMailer();
  sent = memory.sent;
  app = buildAuthApp({ redis, mailer: memory.mailer });
  await createUser({ email: 'teach@school.test', role: 'TEACHER', displayName: 'Ms Teach' });
  await createUser({ email: 'ann@mail.test', displayName: 'Ann' });
  await createUser({ email: 'bob@mail.test', displayName: 'Bob' });
  await createUser({ email: 'out@mail.test', displayName: 'Outsider' });
  courseId = String(
    await createCourse({
      teachers: ['teach@school.test'],
      students: ['ann@mail.test', 'bob@mail.test'],
    }),
  );
});
afterAll(disconnectTestInfra);

const call = (s: Session, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) => {
  const req = s.agent[method](`/api/v1${path}`).set('Origin', ORIGIN);
  return method === 'get' ? req : req.set('X-CSRF-Token', s.csrfToken);
};

async function waitForMail(to: string, subject: RegExp) {
  for (let i = 0; i < 100; i++) {
    const found = sent.find((m) => m.to === to && subject.test(m.subject));
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`no mail to ${to} matching ${subject}`);
}

async function setUp(dueInMs = 86_400_000) {
  const teacher = await login(app, 'teach@school.test');
  const created = await call(teacher, 'post', `/courses/${courseId}/assignments`).send({
    title: 'Essay on photosynthesis',
    instructions: 'Two pages.',
    dueAt: new Date(Date.now() + dueInMs).toISOString(),
    maxMark: 20,
  });
  expect(created.status).toBe(201);
  return { teacher, id: created.body.data.id as string };
}

/** Starts an upload, PUTs the bytes to the pre-signed URL, returns the file id. */
async function upload(s: Session, id: string, body: Buffer, contentType = 'application/pdf') {
  const started = await call(s, 'post', `/assignments/${id}/files`).send({
    fileName: 'my work.pdf',
    contentType,
    sizeBytes: body.length,
  });
  expect(started.status).toBe(201);
  const put = await fetch(started.body.data.uploadUrl, {
    method: 'PUT',
    headers: started.body.data.headers,
    body,
  });
  expect(put.status).toBe(200);
  return started.body.data.file.id as string;
}

describe('assignments', () => {
  it('drafts are hidden from students; publishing shows them and emails each student once', async () => {
    const { teacher, id } = await setUp();
    const ann = await login(app, 'ann@mail.test');
    expect((await call(ann, 'get', `/assignments/${id}`)).status).toBe(404);
    expect((await call(ann, 'get', `/courses/${courseId}/assignments`)).body.data).toEqual([]);

    const published = await call(teacher, 'patch', `/assignments/${id}`).send({
      status: 'PUBLISHED',
    });
    expect(published.status).toBe(200);
    expect(published.body.data.counts).toEqual({ students: 2, submitted: 0, graded: 0 });
    const mail = await waitForMail('ann@mail.test', /New assignment/);
    expect(mail.text).toContain(`${ORIGIN}/courses/${courseId}/assignments/${id}`);
    await waitForMail('bob@mail.test', /New assignment/);

    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'CLOSED' });
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    await new Promise((r) => setTimeout(r, 100));
    expect(sent.filter((m) => m.to === 'ann@mail.test')).toHaveLength(1);

    const list = await call(ann, 'get', `/courses/${courseId}/assignments`);
    expect(list.body.data).toEqual([
      expect.objectContaining({ id, canManage: false, counts: null, mySubmission: null }),
    ]);
  });

  it('only the course’s teachers set work; others get 403 or 404', async () => {
    const ann = await login(app, 'ann@mail.test');
    const asStudent = await call(ann, 'post', `/courses/${courseId}/assignments`).send({
      title: 'Mine',
      dueAt: new Date().toISOString(),
    });
    expect(asStudent.status).toBe(403);
    const outsider = await login(app, 'out@mail.test');
    expect((await call(outsider, 'get', `/courses/${courseId}/assignments`)).status).toBe(404);
    await createUser({ email: 'other@school.test', role: 'TEACHER' });
    const otherTeacher = await login(app, 'other@school.test');
    const { id } = await setUp();
    expect((await call(otherTeacher, 'get', `/assignments/${id}`)).status).toBe(404);
    await createUser({ email: 'sup@school.test', role: 'SUPERVISOR' });
    const sup = await login(app, 'sup@school.test');
    expect((await call(sup, 'get', `/assignments/${id}`)).status).toBe(403);
  });
});

describe('submissions and grading', () => {
  it('a student hands in a checked file; the teacher sees who is missing, grades, and the student sees the mark', async () => {
    const { teacher, id } = await setUp();
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    const ann = await login(app, 'ann@mail.test');
    const fileId = await upload(ann, id, PDF);

    const submitted = await call(ann, 'put', `/assignments/${id}/submission`).send({
      fileIds: [fileId],
      comment: 'Done',
    });
    expect(submitted.status).toBe(200);
    expect(submitted.body.data).toMatchObject({ state: 'SUBMITTED', late: false, mark: null });
    const attached = await CourseworkFileModel.findById(fileId).lean();
    expect(attached).toMatchObject({ status: 'ATTACHED', expiresAt: null });
    // Moved out of pending/ (which expires) into files/ (which is scanned).
    expect(attached?.key).toMatch(/^coursework\/files\//);
    expect(await testStorage().head(attached!.key)).not.toBeNull();
    expect(
      await testStorage().head(attached!.key.replace('coursework/files/', 'coursework/pending/')),
    ).toBeNull();

    const rows = await call(teacher, 'get', `/assignments/${id}/submissions`);
    expect(rows.body.data.map((r: { state: string }) => r.state)).toEqual(['SUBMITTED', 'MISSING']);
    const submissionId = rows.body.data[0].submission.id as string;

    // The teacher can download the work; the link forces a download.
    const link = await call(teacher, 'get', `/coursework-files/${fileId}/download`);
    expect(link.status).toBe(200);
    expect(decodeURIComponent(link.body.data.url)).toContain('attachment; filename="my work.pdf"');
    const bytes = Buffer.from(await (await fetch(link.body.data.url)).arrayBuffer());
    expect(bytes.equals(PDF)).toBe(true);
    // Another student cannot.
    const bob = await login(app, 'bob@mail.test');
    expect((await call(bob, 'get', `/coursework-files/${fileId}/download`)).status).toBe(404);

    const tooHigh = await call(teacher, 'put', `/submissions/${submissionId}/grade`).send({
      mark: 21,
    });
    expect(tooHigh.status).toBe(400);
    expect(
      (await call(ann, 'put', `/submissions/${submissionId}/grade`).send({ mark: 20 })).status,
    ).toBe(403);
    const graded = await call(teacher, 'put', `/submissions/${submissionId}/grade`).send({
      mark: 17,
      feedback: 'Good structure.',
    });
    expect(graded.status).toBe(200);
    const mail = await waitForMail('ann@mail.test', /Your grade/);
    expect(mail.text).not.toContain('17');

    const mine = await call(ann, 'get', `/assignments/${id}`);
    expect(mine.body.data.mySubmission).toMatchObject({
      state: 'GRADED',
      mark: 17,
      feedback: 'Good structure.',
    });
    // Graded work is final.
    const again = await call(ann, 'put', `/assignments/${id}/submission`).send({
      fileIds: [fileId],
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_GRADED');
    // And the teacher cannot lower the maximum below a given mark.
    const lower = await call(teacher, 'patch', `/assignments/${id}`).send({ maxMark: 10 });
    expect(lower.status).toBe(400);
  });

  it('a file that is not what it claims is rejected and deleted', async () => {
    const { teacher, id } = await setUp();
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    const ann = await login(app, 'ann@mail.test');
    const fake = await upload(ann, id, Buffer.from('<html><script>alert(1)</script></html>'));
    const { key } = (await CourseworkFileModel.findById(fake).lean())!;
    expect(await testStorage().head(key)).not.toBeNull();
    const res = await call(ann, 'put', `/assignments/${id}/submission`).send({ fileIds: [fake] });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toContain('not a valid application/pdf');
    expect(await CourseworkFileModel.exists({ _id: fake })).toBeNull();
    expect(await testStorage().head(key)).toBeNull();
    expect(await SubmissionModel.countDocuments()).toBe(0);
  });

  it('a file the student never uploaded, or someone else’s, cannot be attached', async () => {
    const { teacher, id } = await setUp();
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    const ann = await login(app, 'ann@mail.test');
    const bob = await login(app, 'bob@mail.test');
    const started = await call(ann, 'post', `/assignments/${id}/files`).send({
      fileName: 'never.pdf',
      contentType: 'application/pdf',
      sizeBytes: 100,
    });
    const notUploaded = await call(ann, 'put', `/assignments/${id}/submission`).send({
      fileIds: [started.body.data.file.id],
    });
    expect(notUploaded.status).toBe(400);
    const annsFile = await upload(ann, id, PDF);
    const stolen = await call(bob, 'put', `/assignments/${id}/submission`).send({
      fileIds: [annsFile],
    });
    expect(stolen.status).toBe(400);
  });

  it('work after the deadline is accepted and marked late; resubmitting replaces the files', async () => {
    const { teacher, id } = await setUp(-60_000);
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    const ann = await login(app, 'ann@mail.test');
    const first = await upload(ann, id, PDF);
    await call(ann, 'put', `/assignments/${id}/submission`).send({ fileIds: [first] });
    const second = await upload(ann, id, PDF);
    const res = await call(ann, 'put', `/assignments/${id}/submission`).send({ fileIds: [second] });
    expect(res.body.data).toMatchObject({ state: 'LATE', late: true });
    expect(res.body.data.files.map((f: { id: string }) => f.id)).toEqual([second]);
    expect(await CourseworkFileModel.exists({ _id: first })).toBeNull();
  });

  it('closed assignments take no more work, and a draft with submissions cannot go back', async () => {
    const { teacher, id } = await setUp();
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    const ann = await login(app, 'ann@mail.test');
    const fileId = await upload(ann, id, PDF);
    await call(ann, 'put', `/assignments/${id}/submission`).send({ fileIds: [fileId] });
    const back = await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'DRAFT' });
    expect(back.body.error.code).toBe('HAS_SUBMISSIONS');
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'CLOSED' });
    const late = await call(ann, 'post', `/assignments/${id}/files`).send({
      fileName: 'x.pdf',
      contentType: 'application/pdf',
      sizeBytes: 10,
    });
    expect(late.body.error.code).toBe('ASSIGNMENT_CLOSED');
    expect((await call(teacher, 'delete', `/assignments/${id}`)).status).toBe(409);
  });

  it('teachers attach files that enrolled students can download', async () => {
    const { teacher, id } = await setUp();
    const sheet = await upload(teacher, id, PDF);
    const updated = await call(teacher, 'patch', `/assignments/${id}`).send({
      attachmentIds: [sheet],
      status: 'PUBLISHED',
    });
    expect(updated.body.data.attachments).toHaveLength(1);
    const bob = await login(app, 'bob@mail.test');
    expect((await call(bob, 'get', `/coursework-files/${sheet}/download`)).status).toBe(200);
    const outsider = await login(app, 'out@mail.test');
    expect((await call(outsider, 'get', `/coursework-files/${sheet}/download`)).status).toBe(404);
  });
});

describe('virus scan (ADR-058)', () => {
  it('with the scan required, a file is handed out only once tagged clean', async () => {
    app = buildAuthApp({ redis, malwareScan: 'required' });
    const { teacher, id } = await setUp();
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    const ann = await login(app, 'ann@mail.test');
    const fileId = await upload(ann, id, PDF);
    expect(
      (await call(ann, 'put', `/assignments/${id}/submission`).send({ fileIds: [fileId] })).status,
    ).toBe(200);
    const { key } = (await CourseworkFileModel.findById(fileId).lean())!;
    const config = testConfig();
    // GuardDuty tags as its own principal; here the storage root account
    // plays that part (the app's own user may only read tags).
    const scanner = createS3Client({
      ...config,
      S3_ACCESS_KEY_ID: process.env.STORAGE_ROOT_USER ?? config.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: process.env.STORAGE_ROOT_PASSWORD ?? config.S3_SECRET_ACCESS_KEY,
    });
    const tagAs = (value: string) =>
      scanner.send(
        new PutObjectTaggingCommand({
          Bucket: config.S3_BUCKET_UPLOADS,
          Key: key,
          Tagging: { TagSet: [{ Key: 'GuardDutyMalwareScanStatus', Value: value }] },
        }),
      );
    const download = () => call(teacher, 'get', `/coursework-files/${fileId}/download`);

    const waiting = await download();
    expect(waiting.status).toBe(409);
    expect(waiting.body.error.code).toBe('FILE_BEING_SCANNED');

    await tagAs('NO_THREATS_FOUND');
    expect((await download()).status).toBe(200);

    await tagAs('THREATS_FOUND');
    const blocked = await download();
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('FILE_BLOCKED');

    await tagAs('UNSUPPORTED');
    expect((await download()).status).toBe(403);
  });
});

describe('the week agenda', () => {
  it('students see published work due in the window with their state; teachers see work to grade', async () => {
    const { teacher, id } = await setUp(2 * 86_400_000);
    const draft = await call(teacher, 'post', `/courses/${courseId}/assignments`).send({
      title: 'Not yet',
      dueAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const later = await call(teacher, 'post', `/courses/${courseId}/assignments`).send({
      title: 'Next month',
      dueAt: new Date(Date.now() + 40 * 86_400_000).toISOString(),
    });
    await call(teacher, 'patch', `/assignments/${id}`).send({ status: 'PUBLISHED' });
    await call(teacher, 'patch', `/assignments/${later.body.data.id}`).send({
      status: 'PUBLISHED',
    });
    const ann = await login(app, 'ann@mail.test');
    const annsWork = await upload(ann, id, PDF);
    await call(ann, 'put', `/assignments/${id}/submission`).send({ fileIds: [annsWork] });

    const from = new Date().toISOString();
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const week = `/users/me/agenda?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const mine = await call(ann, 'get', week);
    expect(mine.status).toBe(200);
    expect(mine.body.data).toEqual([
      expect.objectContaining({ assignmentId: id, state: 'SUBMITTED', toGrade: null }),
    ]);
    const bob = await login(app, 'bob@mail.test');
    expect((await call(bob, 'get', week)).body.data[0]).toMatchObject({ state: 'MISSING' });

    const theirs = await call(teacher, 'get', week);
    expect(theirs.body.data.map((i: { title: string }) => i.title)).toEqual([
      'Not yet',
      'Essay on photosynthesis',
    ]);
    expect(theirs.body.data[1]).toMatchObject({ toGrade: 1, state: null });
    expect(theirs.body.data[0]).toMatchObject({
      assignmentId: draft.body.data.id,
      status: 'DRAFT',
    });

    const outsider = await login(app, 'out@mail.test');
    expect((await call(outsider, 'get', week)).body.data).toEqual([]);
    const tooLong = new Date(Date.now() + 60 * 86_400_000).toISOString();
    expect(
      (
        await call(
          ann,
          'get',
          `/users/me/agenda?from=${encodeURIComponent(from)}&to=${encodeURIComponent(tooLong)}`,
        )
      ).status,
    ).toBe(400);
  });
});
