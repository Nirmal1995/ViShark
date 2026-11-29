import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { courses } from '../api/endpoints.ts';
import type { CourseDto } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import {
  Badge,
  ErrorNotice,
  Field,
  Loading,
  Select,
  TextArea,
  useAction,
  useLoad,
} from '../components/ui.tsx';

export const LEVEL_LABEL = { HIGHER: 'Higher level', ORDINARY: 'Ordinary level' } as const;

export function CoursesPage() {
  const { user, can } = useAuth();
  const isAdmin = can('course:manage');
  const [status, setStatus] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const { data, error } = useLoad(() => courses.list(isAdmin ? { status } : {}), [isAdmin, status]);

  return (
    <section>
      <div className="page-head">
        <h1>{isAdmin ? 'Courses' : 'My courses'}</h1>
        {isAdmin ? (
          <div className="segmented" role="group" aria-label="Show">
            {(['ACTIVE', 'ARCHIVED'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={status === value}
                onClick={() => setStatus(value)}
              >
                {value === 'ACTIVE' ? 'Active' : 'Archived'}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {isAdmin && status === 'ACTIVE' ? <NewCourseForm /> : null}
      <ErrorNotice error={error} />
      {!data && !error ? <Loading /> : null}
      {data && data.items.length === 0 ? (
        <p className="empty">
          {isAdmin
            ? 'No courses here yet.'
            : user?.role === 'TEACHER'
              ? 'You are not teaching a course yet. An administrator assigns teachers to courses.'
              : 'You are not enrolled in a course yet. Your school enrols you; ask them if this looks wrong.'}
        </p>
      ) : null}
      {data && data.items.length > 0 ? (
        <ul className="course-grid">
          {data.items.map((course) => (
            <li key={course.id}>
              <CourseCard course={course} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function CourseCard({ course }: { course: CourseDto }) {
  return (
    <Link to={`/courses/${course.id}`} className="course-card">
      <span className="course-meta">
        {course.subject?.name ?? 'Course'}
        {course.level ? ` · ${LEVEL_LABEL[course.level]}` : ''}
      </span>
      <strong>{course.title}</strong>
      <span className="course-foot">
        {course.lessonCount} {course.lessonCount === 1 ? 'lesson' : 'lessons'}
        {course.teachers.length > 0
          ? ` · ${course.teachers.map((t) => t.displayName).join(', ')}`
          : ''}
      </span>
      {course.access === 'TEACHER' ? <Badge>You teach this</Badge> : null}
      {course.status === 'ARCHIVED' ? <Badge tone="muted">Archived</Badge> : null}
    </Link>
  );
}

function NewCourseForm() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [level, setLevel] = useState<'' | 'HIGHER' | 'ORDINARY'>('');
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const created = await run(() =>
      courses.create({
        title: title.trim(),
        description: description.trim(),
        level: level || null,
      }),
    );
    if (created) await navigate(`/courses/${created.id}`);
  }

  if (!open) {
    return (
      <p>
        <button type="button" onClick={() => setOpen(true)}>
          New course
        </button>
      </p>
    );
  }

  return (
    <form className="panel" onSubmit={(e) => void onSubmit(e)} noValidate>
      <h2>New course</h2>
      <ErrorNotice error={error} />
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
          {busy ? 'Creating…' : 'Create course'}
        </button>
        <button type="button" className="secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
