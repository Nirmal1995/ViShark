import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { coursework } from '../api/endpoints.ts';
import type { AssignmentDto } from '../api/types.ts';
import {
  Badge,
  ErrorNotice,
  Field,
  Loading,
  TextArea,
  useAction,
  useLoad,
} from '../components/ui.tsx';
import { formatDue, fromLocalInput } from '../lib/coursework.ts';

export const STATE_LABEL = {
  MISSING: 'Not handed in',
  SUBMITTED: 'Handed in',
  LATE: 'Handed in late',
  GRADED: 'Graded',
} as const;

export function StateBadge({ state }: { state: keyof typeof STATE_LABEL }) {
  const tone =
    state === 'GRADED' || state === 'SUBMITTED' ? 'ok' : state === 'LATE' ? 'warn' : 'muted';
  return <Badge tone={tone}>{STATE_LABEL[state]}</Badge>;
}

export function StatusBadge({ status }: { status: AssignmentDto['status'] }) {
  if (status === 'DRAFT') return <Badge tone="muted">Draft</Badge>;
  if (status === 'CLOSED') return <Badge tone="muted">Closed</Badge>;
  return <Badge tone="ok">Open</Badge>;
}

/** The course page's assignment list (ADR-054), with a form for the course's teachers. */
export function CourseAssignments({ courseId, manages }: { courseId: string; manages: boolean }) {
  const { data, error, reload } = useLoad(() => coursework.list(courseId), [courseId]);

  return (
    <section aria-labelledby="assignments-heading">
      <h2 id="assignments-heading">Assignments</h2>
      <ErrorNotice error={error} />
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <p className="hint">
          {manages ? 'No assignments yet.' : 'No assignments have been set yet.'}
        </p>
      ) : (
        <ul className="review-list">
          {data.map((a) => (
            <li key={a.id} className="review-item">
              <div className="review-head">
                <div>
                  <Link to={`/courses/${courseId}/assignments/${a.id}`}>
                    <strong>{a.title}</strong>
                  </Link>
                  <br />
                  <small>
                    Due {formatDue(a.dueAt)} · out of {a.maxMark}
                  </small>
                </div>
                <div className="badges">
                  {manages ? <StatusBadge status={a.status} /> : null}
                  {manages && a.counts ? (
                    <Badge>
                      {a.counts.submitted}/{a.counts.students} handed in · {a.counts.graded} graded
                    </Badge>
                  ) : null}
                  {!manages ? (
                    a.mySubmission ? (
                      <StateBadge state={a.mySubmission.state} />
                    ) : (
                      <StateBadge state="MISSING" />
                    )
                  ) : null}
                  {!manages && a.status === 'CLOSED' ? <StatusBadge status="CLOSED" /> : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {manages ? <NewAssignmentForm courseId={courseId} onCreated={reload} /> : null}
    </section>
  );
}

function NewAssignmentForm({ courseId, onCreated }: { courseId: string; onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [maxMark, setMaxMark] = useState('100');
  const [instructions, setInstructions] = useState('');
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const created = await run(() =>
      coursework.create(courseId, {
        title: title.trim(),
        dueAt: fromLocalInput(dueAt),
        maxMark: Number(maxMark),
        instructions: instructions.trim(),
      }),
    );
    if (created) {
      setTitle('');
      setDueAt('');
      setInstructions('');
      onCreated();
    }
  }

  return (
    <form className="panel" onSubmit={(e) => void onSubmit(e)} noValidate>
      <h3>Set an assignment</h3>
      <p className="hint">
        It starts as a draft. Attach files and publish it from its page; students are emailed when
        you publish.
      </p>
      <ErrorNotice error={error} />
      <Field
        label="Title"
        maxLength={150}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="row">
        <Field
          label="Due"
          type="datetime-local"
          value={dueAt}
          onChange={(e) => setDueAt(e.target.value)}
        />
        <Field
          label="Marked out of"
          type="number"
          min={1}
          max={1000}
          value={maxMark}
          onChange={(e) => setMaxMark(e.target.value)}
        />
      </div>
      <TextArea
        label="Instructions"
        rows={4}
        maxLength={10000}
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
      />
      <button
        type="submit"
        disabled={busy || title.trim().length < 3 || !dueAt || !(Number(maxMark) >= 1)}
      >
        {busy ? 'Saving…' : 'Save as draft'}
      </button>
    </form>
  );
}
