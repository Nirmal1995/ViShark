import { useState } from 'react';
import type { FormEvent } from 'react';
import { courses as coursesApi, packs } from '../../api/endpoints.ts';
import type { CourseDto, PackDto } from '../../api/types.ts';
import {
  Badge,
  ErrorNotice,
  Field,
  Loading,
  Notice,
  TextArea,
  useAction,
  useLoad,
} from '../../components/ui.tsx';

/** Packs: named sets of courses students can pick when they sign up (ADR-053). */
export function PacksPage() {
  const { data, error, reload } = useLoad(
    () => Promise.all([packs.list(), coursesApi.list({ status: 'ACTIVE' })]),
    [],
  );
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading />;
  const [list, courseList] = data;
  return (
    <section>
      <h1>Packs</h1>
      <p className="lead">
        Students can choose a pack when they sign up. Approving the sign-up enrols them in the
        pack’s courses.
      </p>
      <PackForm courses={courseList.items} onSaved={reload} />
      {list.length === 0 ? <Notice>No packs yet.</Notice> : null}
      <ul className="review-list">
        {list.map((pack) => (
          <PackItem key={pack.id} pack={pack} courses={courseList.items} onChanged={reload} />
        ))}
      </ul>
    </section>
  );
}

function CoursePicker({
  courses,
  selected,
  onChange,
}: {
  courses: CourseDto[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset className="checks">
      <legend>Courses</legend>
      {courses.map((course) => (
        <label key={course.id}>
          <input
            type="checkbox"
            checked={selected.includes(course.id)}
            onChange={() =>
              onChange(
                selected.includes(course.id)
                  ? selected.filter((id) => id !== course.id)
                  : [...selected, course.id],
              )
            }
          />
          {course.title}
        </label>
      ))}
    </fieldset>
  );
}

function PackForm({
  courses,
  pack,
  onSaved,
}: {
  courses: CourseDto[];
  pack?: PackDto;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(pack?.title ?? '');
  const [description, setDescription] = useState(pack?.description ?? '');
  const [courseIds, setCourseIds] = useState<string[]>(pack?.courses.map((c) => c.id) ?? []);
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const body = { title: title.trim(), description: description.trim(), courseIds };
    const saved = await run(() => (pack ? packs.update(pack.id, body) : packs.create(body)));
    if (saved) {
      if (!pack) {
        setTitle('');
        setDescription('');
        setCourseIds([]);
      }
      onSaved();
    }
  }

  return (
    <form className="panel" onSubmit={(e) => void onSubmit(e)} noValidate>
      {pack ? null : <h2>New pack</h2>}
      <ErrorNotice error={error} />
      <Field label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <TextArea
        label="Description"
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <CoursePicker courses={courses} selected={courseIds} onChange={setCourseIds} />
      <button type="submit" disabled={busy || title.trim().length < 3 || courseIds.length === 0}>
        {busy ? 'Saving…' : pack ? 'Save pack' : 'Create pack'}
      </button>
    </form>
  );
}

function PackItem({
  pack,
  courses,
  onChanged,
}: {
  pack: PackDto;
  courses: CourseDto[];
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();
  const archived = pack.status === 'ARCHIVED';

  async function toggle() {
    if (await run(() => packs.update(pack.id, { status: archived ? 'ACTIVE' : 'ARCHIVED' }))) {
      onChanged();
    }
  }

  return (
    <li className="review-item">
      <div className="review-head">
        <div>
          <strong>{pack.title}</strong>
          <br />
          <small>{pack.courses.map((c) => c.title).join(', ') || 'No courses'}</small>
        </div>
        {archived ? <Badge tone="muted">Archived</Badge> : <Badge tone="ok">On sign-up page</Badge>}
      </div>
      {pack.description ? <p>{pack.description}</p> : null}
      <ErrorNotice error={error} />
      {editing ? (
        <PackForm
          courses={courses}
          pack={pack}
          onSaved={() => {
            setEditing(false);
            onChanged();
          }}
        />
      ) : null}
      <div className="row-actions">
        <button type="button" className="link" onClick={() => setEditing((v) => !v)}>
          {editing ? 'Close' : 'Edit'}
        </button>
        <button type="button" className="link" disabled={busy} onClick={() => void toggle()}>
          {archived ? 'Put back on sign-up page' : 'Archive'}
        </button>
      </div>
    </li>
  );
}
