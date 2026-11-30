import { COURSEWORK_MAX_FILES, type CourseworkFileDto } from '@streamhub/contracts';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError } from '../api/client.ts';
import { coursework } from '../api/endpoints.ts';
import type { AssignmentDto, SubmissionDto, SubmissionRowDto } from '../api/types.ts';
import {
  ErrorNotice,
  Field,
  Loading,
  Notice,
  TextArea,
  formatBytes,
  formatDate,
  useAction,
  useLoad,
} from '../components/ui.tsx';
import {
  ACCEPT,
  ALLOWED_DESCRIPTION,
  checkFile,
  downloadCourseworkFile,
  formatDue,
  fromLocalInput,
  toLocalInput,
  uploadCourseworkFile,
} from '../lib/coursework.ts';
import { StateBadge, StatusBadge } from './CourseAssignments.tsx';
import { NotFoundPage } from './NotFoundPage.tsx';

/** One assignment (ADR-054): the teacher's view or the student's, decided by the server. */
export function AssignmentPage() {
  const { courseId = '', assignmentId = '' } = useParams();
  const { data, error, reload, setData } = useLoad(
    () => coursework.get(assignmentId),
    [assignmentId],
  );

  if (error instanceof ApiError && error.status === 404) return <NotFoundPage />;
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading />;

  return (
    <section>
      <p className="crumbs">
        <Link to={`/courses/${courseId}`}>Back to the course</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>{data.title}</h1>
          <p className="course-meta">
            Due {formatDue(data.dueAt)} · marked out of {data.maxMark}
          </p>
        </div>
        {data.canManage || data.status === 'CLOSED' ? <StatusBadge status={data.status} /> : null}
      </div>
      {data.instructions ? <p className="pre lead ruled">{data.instructions}</p> : null}
      {data.attachments.length > 0 ? (
        <>
          <h2>Files from your teacher</h2>
          <FileList files={data.attachments} />
        </>
      ) : null}

      {data.canManage ? (
        <TeacherView assignment={data} onChanged={setData} onReload={reload} />
      ) : (
        <StudentView assignment={data} onChanged={reload} />
      )}
    </section>
  );
}

function FileList({
  files,
  onRemove,
}: {
  files: CourseworkFileDto[];
  onRemove?: (id: string) => void;
}) {
  const { error, run } = useAction();
  return (
    <>
      <ErrorNotice error={error} />
      <ul className="file-list">
        {files.map((file) => (
          <li key={file.id}>
            <button
              type="button"
              className="link"
              onClick={() => void run(() => downloadCourseworkFile(file.id))}
            >
              {file.fileName}
            </button>{' '}
            <small>{formatBytes(file.sizeBytes)}</small>
            {onRemove ? (
              <>
                {' '}
                <button type="button" className="link danger" onClick={() => onRemove(file.id)}>
                  Remove
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Picks files, uploads each straight to storage, and hands back their ids. */
function FilePicker({
  assignmentId,
  max,
  onUploaded,
}: {
  assignmentId: string;
  max: number;
  onUploaded: (file: CourseworkFileDto) => void;
}) {
  const [progress, setProgress] = useState<string | null>(null);
  const { busy, error, run, setError } = useAction();

  async function onPick(list: FileList | null) {
    const files = [...(list ?? [])].slice(0, max);
    const problem = files.map(checkFile).find(Boolean);
    if (problem) {
      setError(new Error(problem));
      return;
    }
    await run(async () => {
      for (const file of files) {
        const uploaded = await uploadCourseworkFile(assignmentId, file, (fraction) =>
          setProgress(`${file.name}: ${Math.round(fraction * 100)}%`),
        );
        onUploaded(uploaded);
      }
    });
    setProgress(null);
  }

  return (
    <div className="field">
      <label>
        Add files{' '}
        <input
          type="file"
          multiple
          accept={ACCEPT}
          disabled={busy || max <= 0}
          onChange={(e) => {
            void onPick(e.target.files);
            e.target.value = '';
          }}
        />
      </label>
      <p className="hint">
        {ALLOWED_DESCRIPTION}; up to 25 MB each, {COURSEWORK_MAX_FILES} files in all.
      </p>
      {progress ? <p role="status">Uploading {progress}</p> : null}
      <ErrorNotice error={error} />
    </div>
  );
}

function StudentView({
  assignment,
  onChanged,
}: {
  assignment: AssignmentDto;
  onChanged: () => void;
}) {
  const mine = assignment.mySubmission;
  const [editing, setEditing] = useState(!mine);
  const open = assignment.status === 'PUBLISHED' && !mine?.gradedAt;

  return (
    <>
      <h2>Your work</h2>
      {mine ? <SubmissionSummary submission={mine} maxMark={assignment.maxMark} /> : null}
      {!mine && !open ? <Notice>This assignment is closed.</Notice> : null}
      {open && editing ? (
        <SubmitForm
          assignment={assignment}
          onSubmitted={() => {
            setEditing(false);
            onChanged();
          }}
        />
      ) : null}
      {open && !editing ? (
        <button type="button" className="secondary" onClick={() => setEditing(true)}>
          Replace my work
        </button>
      ) : null}
    </>
  );
}

function SubmissionSummary({
  submission,
  maxMark,
}: {
  submission: SubmissionDto;
  maxMark: number;
}) {
  return (
    <div className="panel">
      <p>
        <StateBadge state={submission.state} /> Handed in {formatDate(submission.submittedAt)}
      </p>
      <FileList files={submission.files} />
      {submission.comment ? <p className="pre">Your note: {submission.comment}</p> : null}
      {submission.gradedAt ? (
        <div className="grade">
          <p className="mark" aria-label={`Mark: ${submission.mark} out of ${maxMark}`}>
            {submission.mark}
            <small>/{maxMark}</small>
          </p>
          {submission.feedback ? <p className="pre feedback ruled">{submission.feedback}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function SubmitForm({
  assignment,
  onSubmitted,
}: {
  assignment: AssignmentDto;
  onSubmitted: () => void;
}) {
  const [files, setFiles] = useState<CourseworkFileDto[]>(assignment.mySubmission?.files ?? []);
  const [comment, setComment] = useState(assignment.mySubmission?.comment ?? '');
  const { busy, error, run } = useAction();
  const late = new Date(assignment.dueAt) < new Date();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const done = await run(() =>
      coursework.submit(
        assignment.id,
        files.map((f) => f.id),
        comment.trim(),
      ),
    );
    if (done) onSubmitted();
  }

  return (
    <form className="panel" onSubmit={(e) => void onSubmit(e)} noValidate>
      {late ? (
        <Notice>The due date has passed. You can still hand in; it will show as late.</Notice>
      ) : null}
      <ErrorNotice error={error} />
      <FileList
        files={files}
        onRemove={(id) => setFiles((all) => all.filter((f) => f.id !== id))}
      />
      <FilePicker
        assignmentId={assignment.id}
        max={COURSEWORK_MAX_FILES - files.length}
        onUploaded={(file) => setFiles((all) => [...all, file])}
      />
      <TextArea
        label="Note to your teacher (optional)"
        rows={2}
        maxLength={2000}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <button type="submit" disabled={busy || files.length === 0}>
        {busy ? 'Handing in…' : assignment.mySubmission ? 'Hand in again' : 'Hand in'}
      </button>
    </form>
  );
}

function TeacherView({
  assignment,
  onChanged,
  onReload,
}: {
  assignment: AssignmentDto;
  onChanged: (a: AssignmentDto) => void;
  onReload: () => void;
}) {
  const navigate = useNavigate();
  const { busy, error, run } = useAction();

  async function setStatus(status: AssignmentDto['status']) {
    if (
      status === 'PUBLISHED' &&
      !assignment.counts?.submitted &&
      assignment.status === 'DRAFT' &&
      !window.confirm('Publish and email the enrolled students?')
    ) {
      return;
    }
    const updated = await run(() => coursework.update(assignment.id, { status }));
    if (updated) onChanged(updated);
  }

  async function remove() {
    if (!window.confirm('Delete this draft and its files?')) return;
    const done = await run(async () => {
      await coursework.remove(assignment.id);
      return true;
    });
    if (done) await navigate(`/courses/${assignment.courseId}`, { replace: true });
  }

  return (
    <>
      <ErrorNotice error={error} />
      <div className="row-actions action-bar">
        {assignment.status === 'DRAFT' ? (
          <>
            <button type="button" disabled={busy} onClick={() => void setStatus('PUBLISHED')}>
              Publish
            </button>
            <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
              Delete draft
            </button>
          </>
        ) : null}
        {assignment.status === 'PUBLISHED' ? (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void setStatus('CLOSED')}
          >
            Close (stop taking work)
          </button>
        ) : null}
        {assignment.status === 'CLOSED' ? (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void setStatus('PUBLISHED')}
          >
            Reopen
          </button>
        ) : null}
      </div>
      <EditPanel assignment={assignment} onSaved={onChanged} />
      {assignment.status !== 'DRAFT' ? (
        <SubmissionsTable assignment={assignment} onGraded={onReload} />
      ) : null}
    </>
  );
}

function EditPanel({
  assignment,
  onSaved,
}: {
  assignment: AssignmentDto;
  onSaved: (a: AssignmentDto) => void;
}) {
  const [title, setTitle] = useState(assignment.title);
  const [dueAt, setDueAt] = useState(toLocalInput(assignment.dueAt));
  const [maxMark, setMaxMark] = useState(String(assignment.maxMark));
  const [instructions, setInstructions] = useState(assignment.instructions);
  const [attachments, setAttachments] = useState(assignment.attachments);
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const updated = await run(() =>
      coursework.update(assignment.id, {
        title: title.trim(),
        dueAt: fromLocalInput(dueAt),
        maxMark: Number(maxMark),
        instructions: instructions.trim(),
        attachmentIds: attachments.map((a) => a.id),
      }),
    );
    if (updated) {
      setSaved(true);
      onSaved(updated);
    }
  }

  return (
    <details className="panel" open={assignment.status === 'DRAFT'}>
      <summary>
        <h2>Details and files</h2>
      </summary>
      <form onSubmit={(e) => void onSubmit(e)} noValidate>
        <ErrorNotice error={error} />
        {saved ? <Notice>Saved.</Notice> : null}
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
          rows={5}
          maxLength={10000}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
        <h3>Files for students</h3>
        <FileList
          files={attachments}
          onRemove={(id) => setAttachments((all) => all.filter((f) => f.id !== id))}
        />
        <FilePicker
          assignmentId={assignment.id}
          max={COURSEWORK_MAX_FILES - attachments.length}
          onUploaded={(file) => setAttachments((all) => [...all, file])}
        />
        <button type="submit" disabled={busy || title.trim().length < 3 || !dueAt}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </form>
    </details>
  );
}

function SubmissionsTable({
  assignment,
  onGraded,
}: {
  assignment: AssignmentDto;
  onGraded: () => void;
}) {
  const { data, error, reload } = useLoad(
    () => coursework.submissions(assignment.id),
    [assignment.id],
  );
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <h2>Hand-ins</h2>
      {data.length === 0 ? <p className="hint">No students are enrolled yet.</p> : null}
      <ul className="review-list">
        {data.map((row) => (
          <SubmissionRow
            key={row.student.id}
            row={row}
            maxMark={assignment.maxMark}
            onGraded={() => {
              reload();
              onGraded();
            }}
          />
        ))}
      </ul>
    </>
  );
}

function SubmissionRow({
  row,
  maxMark,
  onGraded,
}: {
  row: SubmissionRowDto;
  maxMark: number;
  onGraded: () => void;
}) {
  const submission = row.submission;
  const [mark, setMark] = useState(
    typeof submission?.mark === 'number' ? String(submission.mark) : '',
  );
  const [feedback, setFeedback] = useState(submission?.feedback ?? '');
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!submission) return;
    const done = await run(() =>
      coursework.grade(submission.id, { mark: Number(mark), feedback: feedback.trim() }),
    );
    if (done) onGraded();
  }

  return (
    <li className="review-item">
      <div className="review-head">
        <div>
          <strong>{row.student.displayName}</strong> <small>{row.student.email}</small>
          {submission ? (
            <>
              <br />
              <small>Handed in {formatDate(submission.submittedAt)}</small>
            </>
          ) : null}
        </div>
        <StateBadge state={row.state} />
      </div>
      {submission ? (
        <>
          <FileList files={submission.files} />
          {submission.comment ? <p className="pre">Note: {submission.comment}</p> : null}
          <form className="grade-form" onSubmit={(e) => void onSubmit(e)} noValidate>
            <ErrorNotice error={error} />
            <Field
              label={`Mark (out of ${maxMark})`}
              type="number"
              min={0}
              max={maxMark}
              step="0.5"
              value={mark}
              onChange={(e) => setMark(e.target.value)}
            />
            <TextArea
              label="Feedback"
              rows={3}
              maxLength={5000}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
            />
            <button
              type="submit"
              disabled={busy || mark === '' || Number(mark) < 0 || Number(mark) > maxMark}
            >
              {busy ? 'Saving…' : submission.gradedAt ? 'Update grade' : 'Save and release grade'}
            </button>
          </form>
        </>
      ) : null}
    </li>
  );
}
