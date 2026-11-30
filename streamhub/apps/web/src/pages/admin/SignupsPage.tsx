import { useState } from 'react';
import { registrations } from '../../api/endpoints.ts';
import type { RegistrationDto } from '../../api/types.ts';
import { useAuth } from '../../auth/AuthContext.tsx';
import {
  Badge,
  ErrorNotice,
  Field,
  Loading,
  Notice,
  formatDate,
  useAction,
  useLoad,
} from '../../components/ui.tsx';

type Kind = 'STUDENT' | 'TEACHER';
type Status = 'PENDING' | 'APPROVED' | 'REJECTED';

/**
 * Review queues (ADR-053). Supervisors and admins approve student sign-ups,
 * which enrols the student. Admins also review teacher applications and
 * approve them with the school address the teacher will sign in with.
 */
export function SignupsPage() {
  const { can } = useAuth();
  const reviewsTeachers = can('user:manage');
  const [kind, setKind] = useState<Kind>('STUDENT');
  const [status, setStatus] = useState<Status>('PENDING');
  const [pageNumber, setPageNumber] = useState(1);
  const { data, error, reload } = useLoad(
    () => registrations.list({ kind, status, page: pageNumber }),
    [kind, status, pageNumber],
  );

  return (
    <section>
      <h1>Sign-ups</h1>
      <div className="tabs" role="tablist" aria-label="Queue">
        {(
          [
            ['STUDENT', 'Students'],
            ...(reviewsTeachers ? [['TEACHER', 'Teacher applications']] : []),
          ] as [Kind, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={kind === value}
            className={kind === value ? 'tab active' : 'tab'}
            onClick={() => {
              setKind(value);
              setPageNumber(1);
            }}
          >
            {label}
          </button>
        ))}
        <select
          aria-label="Show"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as Status);
            setPageNumber(1);
          }}
        >
          <option value="PENDING">Waiting</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
        </select>
      </div>
      <ErrorNotice error={error} />
      {!data ? (
        <Loading />
      ) : data.items.length === 0 ? (
        <Notice>{status === 'PENDING' ? 'Nothing waiting for review.' : 'None yet.'}</Notice>
      ) : (
        <ul className="review-list">
          {data.items.map((item) => (
            <ReviewItem key={item.id} item={item} onDone={reload} />
          ))}
        </ul>
      )}
      {data && data.meta.totalPages > 1 ? (
        <div className="pager">
          <button
            type="button"
            className="secondary"
            disabled={pageNumber <= 1}
            onClick={() => setPageNumber((n) => n - 1)}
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
            onClick={() => setPageNumber((n) => n + 1)}
          >
            Next
          </button>
        </div>
      ) : null}
    </section>
  );
}

function ReviewItem({ item, onDone }: { item: RegistrationDto; onDone: () => void }) {
  const [loginEmail, setLoginEmail] = useState('');
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const { busy, error, run } = useAction();
  const pending = item.status === 'PENDING';
  const asked = [
    ...(item.pack ? [`Pack: ${item.pack.title}`] : []),
    ...item.courses.map((c) => c.title),
  ];

  async function approve() {
    const body = item.kind === 'TEACHER' ? { loginEmail: loginEmail.trim() } : {};
    if (await run(() => registrations.approve(item.id, body))) onDone();
  }

  async function reject() {
    if (await run(() => registrations.reject(item.id, reason.trim()))) onDone();
  }

  return (
    <li className="review-item">
      <div className="review-head">
        <div>
          <strong>{item.name}</strong> <small>{item.email}</small>
          <br />
          <small>Signed up {formatDate(item.createdAt)}</small>
        </div>
        {item.kind === 'STUDENT' && pending ? (
          item.emailVerified ? (
            <Badge tone="ok">Email confirmed</Badge>
          ) : (
            <Badge tone="warn">Email not confirmed</Badge>
          )
        ) : null}
        {!pending ? (
          <Badge tone={item.status === 'APPROVED' ? 'ok' : 'muted'}>
            {item.status === 'APPROVED' ? 'Approved' : 'Rejected'}
          </Badge>
        ) : null}
      </div>
      {item.kind === 'STUDENT' ? (
        <p>{asked.length ? asked.join(' · ') : <small>No courses chosen</small>}</p>
      ) : (
        <>
          <p>
            <strong>Subjects:</strong> {item.subjects}
          </p>
          {item.message ? <p className="pre">{item.message}</p> : null}
        </>
      )}
      {!pending ? (
        <p className="hint">
          {item.reviewedBy ? `By ${item.reviewedBy.displayName}, ` : ''}
          {formatDate(item.reviewedAt)}
          {item.reason ? `. Reason: ${item.reason}` : ''}
        </p>
      ) : null}
      <ErrorNotice error={error} />
      {pending ? (
        <div className="review-actions">
          {item.kind === 'TEACHER' ? (
            <Field
              label="School email to sign in with"
              type="email"
              autoComplete="off"
              hint="Create the mailbox first. The activation link goes to their personal address."
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
            />
          ) : null}
          {rejecting ? (
            <Field
              label="Reason (sent to them, optional)"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          ) : null}
          <div className="row-actions">
            {!rejecting ? (
              <button
                type="button"
                disabled={
                  busy ||
                  (item.kind === 'STUDENT' && !item.emailVerified) ||
                  (item.kind === 'TEACHER' && !loginEmail.trim())
                }
                onClick={() => void approve()}
              >
                {item.kind === 'STUDENT' ? 'Approve and enrol' : 'Approve and invite'}
              </button>
            ) : null}
            {rejecting ? (
              <>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => void reject()}
                >
                  Confirm rejection
                </button>
                <button type="button" className="secondary" onClick={() => setRejecting(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="secondary" onClick={() => setRejecting(true)}>
                Reject
              </button>
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}
