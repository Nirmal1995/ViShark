import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateData } from '../../src/database/migrations.ts';
import { createMemoryMailer, type MailMessage } from '../../src/infrastructure/mailer.ts';
import { AuditLogModel } from '../../src/modules/audit/audit.model.ts';
import { InvitationTokenModel } from '../../src/modules/auth/tokens.ts';
import { UserModel } from '../../src/modules/users/user.model.ts';
import {
  ORIGIN,
  PASSWORD,
  buildAuthApp,
  connectTestInfra,
  createUser,
  disconnectTestInfra,
  login,
  resetTestData,
  testConfig,
} from './setup.ts';

/**
 * ADR-049: accounts come from administrator invitations. Public sign-up is
 * off (the production default), an invited account cannot sign in until the
 * person chooses a password from the emailed link, and every admin change is
 * audited.
 */

const config = testConfig({ AUTH_PUBLIC_REGISTRATION: 'false' });
let redis: Redis;
let app: ReturnType<typeof buildAuthApp>;
let sent: MailMessage[];
type Session = Awaited<ReturnType<typeof login>>;
let admin: Session;

async function nextEmail(to: string, timeoutMs = 3000): Promise<MailMessage> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = sent.find((m) => m.to === to);
    if (found) {
      sent.splice(sent.indexOf(found), 1);
      return found;
    }
    if (Date.now() > deadline) throw new Error(`no email to ${to}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const tokenFrom = (mail: MailMessage) => /#token=([A-Za-z0-9_-]{43})/.exec(mail.text)?.[1] ?? '';
const publicPost = (path: string, body: object) =>
  request(app).post(`/api/v1${path}`).set('Origin', ORIGIN).send(body);
const api = (s: Session) => ({
  get: (path: string) => s.agent.get(`/api/v1${path}`),
  send: (method: 'post' | 'patch', path: string, body: object = {}) =>
    s.agent[method](`/api/v1${path}`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', s.csrfToken)
      .send(body),
});

async function invite(body: object) {
  return api(admin).send('post', '/admin/users', body);
}

beforeAll(async () => {
  redis = await connectTestInfra(config);
});
beforeEach(async () => {
  await resetTestData();
  const memory = createMemoryMailer();
  sent = memory.sent;
  app = buildAuthApp({ redis, config, mailer: memory.mailer });
  await createUser({ email: 'admin@example.com', role: 'ADMIN' });
  admin = await login(app, 'admin@example.com');
});
afterAll(disconnectTestInfra);

describe('public sign-up', () => {
  it('is closed: accounts come from invitations', async () => {
    const res = await publicPost('/auth/register', {
      email: 'someone@example.com',
      password: PASSWORD,
      displayName: 'Someone',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('REGISTRATION_CLOSED');
    expect(await UserModel.countDocuments({ email: 'someone@example.com' })).toBe(0);
  });
});

describe('invitations', () => {
  it('invites a student who can only sign in after choosing a password', async () => {
    const created = await invite({
      email: 'Student@Example.com',
      displayName: 'Aoife Byrne',
      role: 'STUDENT',
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      email: 'student@example.com',
      role: 'STUDENT',
      status: 'INVITED',
      lastLoginAt: null,
    });

    const mail = await nextEmail('student@example.com');
    expect(mail.subject).toMatch(/invited/);
    expect(mail.text).toContain('as a student');
    expect(mail.text).toContain(`${ORIGIN}/accept-invitation#token=`);
    const token = tokenFrom(mail);
    // Only the hash is stored.
    const [stored] = await InvitationTokenModel.find().lean();
    expect(stored?.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));

    // No password yet: signing in fails exactly like an unknown account.
    const early = await publicPost('/auth/login', { email: 'student@example.com', password: '' });
    expect(early.status).toBe(400);
    const guess = await publicPost('/auth/login', {
      email: 'student@example.com',
      password: PASSWORD,
    });
    expect(guess.status).toBe(401);
    expect(guess.body.error.code).toBe('INVALID_CREDENTIALS');

    // A rejected password does not use up the link.
    const weak = await publicPost('/auth/accept-invitation', {
      token,
      password: 'student@example.com',
    });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('WEAK_PASSWORD');

    const accepted = await publicPost('/auth/accept-invitation', { token, password: PASSWORD });
    expect(accepted.status).toBe(200);
    const user = await UserModel.findOne({ email: 'student@example.com' }).lean();
    expect(user).toMatchObject({ status: 'ACTIVE', role: 'STUDENT' });
    expect(user?.emailVerifiedAt).toBeInstanceOf(Date);

    // Single use.
    const again = await publicPost('/auth/accept-invitation', { token, password: PASSWORD });
    expect(again.body.error.code).toBe('INVALID_TOKEN');
    expect(await InvitationTokenModel.countDocuments()).toBe(0);

    const session = await login(app, 'student@example.com');
    const me = await api(session).get('/users/me');
    expect(me.body.data).toMatchObject({ role: 'STUDENT', emailVerified: true });
  });

  it('invites teachers too, and refuses a duplicate email', async () => {
    const created = await invite({
      email: 'teacher@example.com',
      displayName: 'Mr Walsh',
      role: 'TEACHER',
    });
    expect(created.status).toBe(201);
    expect((await nextEmail('teacher@example.com')).text).toContain('as a teacher');

    const duplicate = await invite({ email: 'teacher@example.com', displayName: 'Again' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('a resent invitation replaces the old link; activated accounts cannot be re-invited', async () => {
    const created = await invite({ email: 'late@example.com', displayName: 'Late Starter' });
    const id = created.body.data.id as string;
    const first = tokenFrom(await nextEmail('late@example.com'));

    expect((await api(admin).send('post', `/admin/users/${id}/invitation`)).status).toBe(202);
    const second = tokenFrom(await nextEmail('late@example.com'));
    expect(second).not.toBe(first);

    const old = await publicPost('/auth/accept-invitation', { token: first, password: PASSWORD });
    expect(old.body.error.code).toBe('INVALID_TOKEN');
    const ok = await publicPost('/auth/accept-invitation', { token: second, password: PASSWORD });
    expect(ok.status).toBe(200);

    const again = await api(admin).send('post', `/admin/users/${id}/invitation`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOT_INVITED');
  });

  it('only administrators manage accounts', async () => {
    await createUser({ email: 'teacher@example.com', role: 'TEACHER' });
    await createUser({ email: 'student@example.com' });
    for (const email of ['teacher@example.com', 'student@example.com']) {
      const session = await login(app, email);
      expect((await api(session).get('/admin/users')).status).toBe(403);
      const res = await api(session).send('post', '/admin/users', {
        email: 'x@example.com',
        displayName: 'X',
      });
      expect(res.status).toBe(403);
    }
    expect((await request(app).get('/api/v1/admin/users')).status).toBe(401);
    expect(await UserModel.countDocuments({ email: 'x@example.com' })).toBe(0);
  });
});

describe('account administration', () => {
  it('lists accounts with filters', async () => {
    await createUser({ email: 'teacher@example.com', role: 'TEACHER', displayName: 'Ms Kelly' });
    await createUser({ email: 'student@example.com', displayName: 'Cian Doyle' });
    await invite({ email: 'pending@example.com', displayName: 'Pending Person' });

    const teachers = await api(admin).get('/admin/users?role=TEACHER');
    expect(teachers.body.data.map((u: { email: string }) => u.email)).toEqual([
      'teacher@example.com',
    ]);
    const invited = await api(admin).get('/admin/users?status=INVITED');
    expect(invited.body.data).toHaveLength(1);
    const byName = await api(admin).get('/admin/users?q=cian');
    expect(byName.body.data.map((u: { email: string }) => u.email)).toEqual([
      'student@example.com',
    ]);
    // The search text is data, not a pattern.
    expect((await api(admin).get('/admin/users?q=.*')).body.data).toHaveLength(0);
    const all = await api(admin).get('/admin/users?pageSize=2');
    expect(all.body.meta).toMatchObject({ total: 4, pageSize: 2, totalPages: 2 });
  });

  it('changes a role, effective on the very next request', async () => {
    const student = await createUser({ email: 'student@example.com' });
    const session = await login(app, 'student@example.com');
    expect((await api(session).get('/users/me')).body.data.role).toBe('STUDENT');

    const res = await api(admin).send('patch', `/admin/users/${student._id.toString()}`, {
      role: 'TEACHER',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('TEACHER');
    expect((await api(session).get('/users/me')).body.data.role).toBe('TEACHER');

    const log = await AuditLogModel.findOne({ action: 'user.updated' }).lean();
    expect(log?.details).toMatchObject({ fields: 'role', role: 'TEACHER' });
  });

  it('deactivating ends every session; administrators cannot change themselves', async () => {
    const student = await createUser({ email: 'student@example.com' });
    const session = await login(app, 'student@example.com');
    const res = await api(admin).send('patch', `/admin/users/${student._id.toString()}`, {
      status: 'DEACTIVATED',
    });
    expect(res.status).toBe(200);
    expect((await api(session).get('/users/me')).status).toBe(401);

    const me = await UserModel.findOne({ email: 'admin@example.com' }).lean();
    const self = await api(admin).send('patch', `/admin/users/${me!._id.toString()}`, {
      role: 'STUDENT',
    });
    expect(self.status).toBe(409);
    expect(self.body.error.code).toBe('SELF_CHANGE');
  });

  it('an invited account can be withdrawn, and switching it back on returns it to INVITED', async () => {
    const created = await invite({ email: 'pending@example.com', displayName: 'Pending' });
    const id = created.body.data.id as string;
    const token = tokenFrom(await nextEmail('pending@example.com'));

    const activate = await api(admin).send('patch', `/admin/users/${id}`, { status: 'ACTIVE' });
    expect(activate.body.error.code).toBe('INVITATION_PENDING');

    await api(admin).send('patch', `/admin/users/${id}`, { status: 'DEACTIVATED' });
    const withdrawn = await publicPost('/auth/accept-invitation', { token, password: PASSWORD });
    expect(withdrawn.body.error.code).toBe('INVALID_TOKEN');

    const back = await api(admin).send('patch', `/admin/users/${id}`, { status: 'ACTIVE' });
    expect(back.body.data.status).toBe('INVITED');
    expect((await api(admin).send('post', `/admin/users/${id}/invitation`)).status).toBe(202);
  });
});

describe('data migration', () => {
  it('turns accounts with the retired role USER into STUDENT, and is idempotent', async () => {
    await UserModel.collection.insertOne({
      email: 'old@example.com',
      displayName: 'Old Account',
      role: 'USER',
      status: 'ACTIVE',
      passwordHash: 'x',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await migrateData();
    await migrateData();
    expect((await UserModel.findOne({ email: 'old@example.com' }).lean())?.role).toBe('STUDENT');
  });
});
