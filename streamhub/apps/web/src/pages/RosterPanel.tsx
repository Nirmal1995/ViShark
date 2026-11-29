import { useState } from 'react';
import type { FormEvent } from 'react';
import { adminUsers, courses } from '../api/endpoints.ts';
import type { AdminUserDto } from '../api/types.ts';
import { ErrorNotice, Field, Loading, formatDate, useAction, useLoad } from '../components/ui.tsx';

/** Who is enrolled. Teachers see it; administrators also enrol and remove students. */
export function RosterPanel({ courseId, canEnrol }: { courseId: string; canEnrol: boolean }) {
  const { data, error, reload } = useLoad(() => courses.enrolments(courseId), [courseId]);
  const remove = useAction();

  async function unenrol(userId: string) {
    await remove.run(() => courses.unenrol(courseId, userId));
    reload();
  }

  return (
    <details className="panel" open={canEnrol}>
      <summary>
        <h2>Students{data ? ` (${data.meta.total})` : ''}</h2>
      </summary>
      <ErrorNotice error={error ?? remove.error} />
      {!data && !error ? <Loading /> : null}
      {data && data.items.length === 0 ? <p className="empty">Nobody is enrolled yet.</p> : null}
      {data && data.items.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Email</th>
              <th scope="col">Enrolled</th>
              {canEnrol ? (
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {data.items.map((e) => (
              <tr key={e.userId}>
                <td>{e.displayName}</td>
                <td>{e.email}</td>
                <td>{formatDate(e.enrolledAt)}</td>
                {canEnrol ? (
                  <td>
                    <button
                      type="button"
                      className="link danger"
                      disabled={remove.busy}
                      onClick={() => void unenrol(e.userId)}
                    >
                      Remove
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {data && data.meta.totalPages > 1 ? (
        <p className="hint">Showing the first {data.items.length}.</p>
      ) : null}
      {canEnrol ? (
        <EnrolForm
          courseId={courseId}
          enrolled={new Set(data?.items.map((e) => e.userId))}
          onEnrolled={reload}
        />
      ) : null}
    </details>
  );
}

function EnrolForm({
  courseId,
  enrolled,
  onEnrolled,
}: {
  courseId: string;
  enrolled: Set<string>;
  onEnrolled: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AdminUserDto[] | null>(null);
  const search = useAction();
  const enrol = useAction();

  async function onSearch(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    const found = await search.run(() =>
      adminUsers.list({ role: 'STUDENT', q: q.length >= 2 ? q : undefined }),
    );
    if (found) setResults(found.items.filter((u) => u.status !== 'DEACTIVATED'));
  }

  async function add(userId: string) {
    const done = await enrol.run(async () => {
      await courses.enrol(courseId, [userId]);
      return true;
    });
    if (done) onEnrolled();
  }

  return (
    <div className="subpanel">
      <h3>Enrol students</h3>
      <form className="inline-form" onSubmit={(e) => void onSearch(e)} role="search">
        <Field
          label="Find a student (name or email)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" disabled={search.busy}>
          Search
        </button>
      </form>
      <ErrorNotice error={search.error ?? enrol.error} />
      {results && results.length === 0 ? (
        <p className="empty">No students found. Invite them from People first.</p>
      ) : null}
      {results && results.length > 0 ? (
        <ul className="pick-list">
          {results.map((u) => (
            <li key={u.id}>
              <span>
                {u.displayName} <small>{u.email}</small>
                {u.status === 'INVITED' ? <small> (invited)</small> : null}
              </span>
              {enrolled.has(u.id) ? (
                <small>Enrolled</small>
              ) : (
                <button
                  type="button"
                  className="secondary"
                  disabled={enrol.busy}
                  onClick={() => void add(u.id)}
                >
                  Enrol
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
