import { useState } from 'react';
import type { FormEvent } from 'react';
import { adminUsers } from '../../api/endpoints.ts';
import type { AdminUserDto, Role } from '../../api/types.ts';
import { useAuth } from '../../auth/AuthContext.tsx';
import {
  Badge,
  ErrorNotice,
  Field,
  Loading,
  Notice,
  Select,
  formatDate,
  useAction,
  useLoad,
} from '../../components/ui.tsx';
import { ROLE_LABEL } from '../../lib/labels.ts';

export function AdminUsersPage() {
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [pageNumber, setPageNumber] = useState(1);
  const { data, error, reload } = useLoad(
    () =>
      adminUsers.list({
        role: role || undefined,
        status: status || undefined,
        q: search.length >= 2 ? search : undefined,
        page: pageNumber,
      }),
    [role, status, search, pageNumber],
  );

  return (
    <section>
      <h1>People</h1>
      <InviteForm onInvited={reload} />
      <form
        className="filters"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setPageNumber(1);
          setSearch(q.trim());
        }}
      >
        <Field label="Name or email" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select
          label="Role"
          value={role}
          onChange={(e) => {
            setRole(e.target.value as Role | '');
            setPageNumber(1);
          }}
        >
          <option value="">Everyone</option>
          <option value="STUDENT">Students</option>
          <option value="TEACHER">Teachers</option>
          <option value="SUPERVISOR">Supervisors</option>
          <option value="ADMIN">Administrators</option>
        </Select>
        <Select
          label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPageNumber(1);
          }}
        >
          <option value="">Any</option>
          <option value="ACTIVE">Active</option>
          <option value="INVITED">Invited</option>
          <option value="PENDING">Waiting for review</option>
          <option value="DEACTIVATED">Deactivated</option>
        </Select>
        <button type="submit">Search</button>
      </form>
      <ErrorNotice error={error} />
      {!data && !error ? <Loading /> : null}
      {data ? (
        <>
          <table className="people">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col">Last sign-in</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((u) => (
                <UserRow key={u.id} user={u} onChanged={reload} />
              ))}
            </tbody>
          </table>
          {data.items.length === 0 ? <p className="empty">Nobody matches.</p> : null}
          {data.meta.totalPages > 1 ? (
            <div className="pager">
              <button
                type="button"
                className="secondary"
                disabled={pageNumber <= 1}
                onClick={() => setPageNumber(pageNumber - 1)}
              >
                Previous
              </button>
              <span>
                Page {data.meta.page} of {data.meta.totalPages}
              </span>
              <button
                type="button"
                className="secondary"
                disabled={pageNumber >= data.meta.totalPages}
                onClick={() => setPageNumber(pageNumber + 1)}
              >
                Next
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function UserRow({ user, onChanged }: { user: AdminUserDto; onChanged: () => void }) {
  const { user: me } = useAuth();
  const self = me?.id === user.id;
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();

  async function changeRole(role: Role) {
    if (role === user.role) return;
    if (!window.confirm(`Make ${user.displayName} ${ROLE_LABEL[role].toLowerCase()}?`)) return;
    if (await run(() => adminUsers.update(user.id, { role }))) onChanged();
  }

  async function toggleStatus() {
    const deactivating = user.status !== 'DEACTIVATED';
    if (
      deactivating &&
      !window.confirm(`Deactivate ${user.displayName}? They are signed out everywhere.`)
    )
      return;
    if (
      await run(() =>
        adminUsers.update(user.id, { status: deactivating ? 'DEACTIVATED' : 'ACTIVE' }),
      )
    )
      onChanged();
  }

  async function resend() {
    const done = await run(async () => {
      await adminUsers.resendInvitation(user.id);
      return true;
    });
    if (done) setSent(true);
  }

  return (
    <tr>
      <td>
        {user.displayName}
        <br />
        <small>{user.email}</small>
        {user.contactEmail ? (
          <>
            <br />
            <small>Emails go to {user.contactEmail}</small>
          </>
        ) : null}
        {error ? <ErrorNotice error={error} /> : null}
      </td>
      <td>
        {self ? (
          ROLE_LABEL[user.role]
        ) : (
          <select
            aria-label={`Role of ${user.displayName}`}
            value={user.role}
            disabled={busy}
            onChange={(e) => void changeRole(e.target.value as Role)}
          >
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        )}
      </td>
      <td>
        {user.status === 'ACTIVE' ? <Badge tone="ok">Active</Badge> : null}
        {user.status === 'INVITED' ? <Badge tone="warn">Invited</Badge> : null}
        {user.status === 'PENDING' ? <Badge tone="warn">Waiting for review</Badge> : null}
        {user.status === 'DEACTIVATED' ? <Badge tone="muted">Deactivated</Badge> : null}
        {user.mfaEnabled ? <Badge>2-step</Badge> : null}
      </td>
      <td>{formatDate(user.lastLoginAt)}</td>
      <td className="row-actions">
        {user.status === 'INVITED' ? (
          sent ? (
            <small>Sent</small>
          ) : (
            <button type="button" className="link" disabled={busy} onClick={() => void resend()}>
              Resend invitation
            </button>
          )
        ) : null}
        {!self ? (
          <button
            type="button"
            className="link danger"
            disabled={busy}
            onClick={() => void toggleStatus()}
          >
            {user.status === 'DEACTIVATED' ? 'Reactivate' : 'Deactivate'}
          </button>
        ) : null}
      </td>
    </tr>
  );
}

function InviteForm({ onInvited }: { onInvited: () => void }) {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<Role>('STUDENT');
  const [contactEmail, setContactEmail] = useState('');
  const [invited, setInvited] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setInvited(null);
    const created = await run(() =>
      adminUsers.invite({
        email: email.trim(),
        displayName: displayName.trim(),
        role,
        ...(contactEmail.trim() ? { contactEmail: contactEmail.trim() } : {}),
      }),
    );
    if (created) {
      setInvited(created.contactEmail ?? created.email);
      setEmail('');
      setContactEmail('');
      setDisplayName('');
      onInvited();
    }
  }

  return (
    <form className="panel" onSubmit={(e) => void onSubmit(e)} noValidate>
      <h2>Invite someone</h2>
      <p className="hint">
        They get an email with a link to choose their password. The link works for 72 hours.
      </p>
      <ErrorNotice error={error} />
      {invited ? <Notice>Invitation sent to {invited}.</Notice> : null}
      <div className="row">
        <Field
          label="Name"
          autoComplete="off"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <Field
          label="Email"
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </Select>
      </div>
      {role !== 'STUDENT' ? (
        <Field
          label="Personal email for the invitation (optional)"
          type="email"
          autoComplete="off"
          hint="Staff sign in with their school address. Until that mailbox exists, send the link to a personal one."
          value={contactEmail}
          onChange={(e) => setContactEmail(e.target.value)}
        />
      ) : null}
      <button type="submit" disabled={busy || !email.trim() || !displayName.trim()}>
        {busy ? 'Sending…' : 'Send invitation'}
      </button>
    </form>
  );
}
