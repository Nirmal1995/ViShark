import { useState } from 'react';
import type { FormEvent } from 'react';
import { adminUsers, courses } from '../../api/endpoints.ts';
import type { CourseDetailDto } from '../../api/types.ts';
import {
  ErrorNotice,
  Field,
  Loading,
  Notice,
  Select,
  TextArea,
  useAction,
  useLoad,
} from '../../components/ui.tsx';

const MAX_TEACHERS = 10;

/** Administrators only: course details, archive, teachers. */
export function CourseAdminPanel({
  course,
  onChanged,
}: {
  course: CourseDetailDto;
  onChanged: () => void;
}) {
  return (
    <details className="panel">
      <summary>
        <h2>Course settings</h2>
      </summary>
      <DetailsForm course={course} onChanged={onChanged} />
      <TeachersForm course={course} onChanged={onChanged} />
    </details>
  );
}

function DetailsForm({ course, onChanged }: { course: CourseDetailDto; onChanged: () => void }) {
  const [title, setTitle] = useState(course.title);
  const [description, setDescription] = useState(course.description);
  const [level, setLevel] = useState<'' | 'HIGHER' | 'ORDINARY'>(course.level ?? '');
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const done = await run(() =>
      courses.update(course.id, {
        title: title.trim(),
        description: description.trim(),
        level: level || null,
      }),
    );
    if (done) {
      setSaved(true);
      onChanged();
    }
  }

  async function toggleArchive() {
    const archiving = course.status === 'ACTIVE';
    if (
      archiving &&
      !window.confirm('Archive this course? Students stop seeing it; nothing is deleted.')
    )
      return;
    const done = await run(() =>
      courses.update(course.id, { status: archiving ? 'ARCHIVED' : 'ACTIVE' }),
    );
    if (done) onChanged();
  }

  return (
    <form className="subpanel" onSubmit={(e) => void onSubmit(e)} noValidate>
      <h3>Details</h3>
      <ErrorNotice error={error} />
      {saved ? <Notice>Saved.</Notice> : null}
      <Field
        label="Title"
        required
        minLength={3}
        maxLength={120}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Select
        label="Level"
        value={level}
        onChange={(e) => setLevel(e.target.value as typeof level)}
      >
        <option value="">Not set</option>
        <option value="HIGHER">Higher level</option>
        <option value="ORDINARY">Ordinary level</option>
      </Select>
      <TextArea
        label="Description"
        rows={3}
        maxLength={2000}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="actions">
        <button type="submit" disabled={busy || title.trim().length < 3}>
          Save
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void toggleArchive()}
        >
          {course.status === 'ACTIVE' ? 'Archive course' : 'Restore course'}
        </button>
      </div>
    </form>
  );
}

function TeachersForm({ course, onChanged }: { course: CourseDetailDto; onChanged: () => void }) {
  const { data: teachers, error: loadError } = useLoad(
    () => adminUsers.list({ role: 'TEACHER', status: 'ACTIVE' }),
    [],
  );
  const [selected, setSelected] = useState(() => new Set(course.teachers.map((t) => t.id)));
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();

  function toggle(id: string) {
    setSaved(false);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_TEACHERS) next.add(id);
      return next;
    });
  }

  async function save() {
    const done = await run(() => courses.setTeachers(course.id, [...selected]));
    if (done) {
      setSaved(true);
      onChanged();
    }
  }

  return (
    <div className="subpanel">
      <h3>Teachers</h3>
      <ErrorNotice error={loadError ?? error} />
      {saved ? <Notice>Teachers updated.</Notice> : null}
      {!teachers && !loadError ? <Loading /> : null}
      {teachers && teachers.items.length === 0 ? (
        <p className="empty">
          No active teacher accounts. Invite one from People with the Teacher role.
        </p>
      ) : null}
      {teachers && teachers.items.length > 0 ? (
        <fieldset className="checks">
          <legend className="visually-hidden">Teachers of this course</legend>
          {teachers.items.map((t) => (
            <label key={t.id}>
              <input type="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} />
              {t.displayName} <small>{t.email}</small>
            </label>
          ))}
        </fieldset>
      ) : null}
      <button type="button" disabled={busy || !teachers} onClick={() => void save()}>
        Save teachers
      </button>
    </div>
  );
}
