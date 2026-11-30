import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError } from '../api/client.ts';
import { courses, videos } from '../api/endpoints.ts';
import type { CourseDetailDto, LessonDto } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { LessonUpload } from '../components/LessonUpload.tsx';
import {
  Badge,
  ErrorNotice,
  Field,
  Loading,
  TextArea,
  formatDuration,
  useAction,
  useLoad,
} from '../components/ui.tsx';
import { CourseAdminPanel } from './admin/CourseAdminPanel.tsx';
import { CourseAssignments } from './CourseAssignments.tsx';
import { LEVEL_LABEL } from './CoursesPage.tsx';
import { NotFoundPage } from './NotFoundPage.tsx';
import { RosterPanel } from './RosterPanel.tsx';

export function CoursePage() {
  const { courseId = '' } = useParams();
  const { can } = useAuth();
  const { data: course, error, reload } = useLoad(() => courses.get(courseId), [courseId]);

  if (error instanceof ApiError && (error.status === 404 || error.status === 400))
    return <NotFoundPage />;
  if (error) return <ErrorNotice error={error} />;
  if (!course) return <Loading />;

  const manages = course.access !== 'STUDENT';
  return (
    <section>
      <p className="crumbs">
        <Link to="/courses">{can('course:manage') ? 'Courses' : 'My courses'}</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>{course.title}</h1>
          <p className="course-meta">
            {[
              course.subject?.name,
              course.level ? LEVEL_LABEL[course.level] : null,
              course.teachers.length > 0
                ? `Taught by ${course.teachers.map((t) => t.displayName).join(', ')}`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {course.status === 'ARCHIVED' ? <Badge tone="muted">Archived</Badge> : null}
      </div>
      {course.description ? <p className="lead">{course.description}</p> : null}
      {course.teacherContacts.length > 0 ? (
        <p className="contacts">
          Questions? Email{' '}
          {course.teacherContacts.map((t, i) => (
            <span key={t.id}>
              {i > 0 ? ', ' : ''}
              {t.displayName} at <a href={`mailto:${t.email}`}>{t.email}</a>
            </span>
          ))}
          .
        </p>
      ) : null}

      <h2>Lessons</h2>
      <LessonList course={course} manages={manages} onChanged={reload} />
      {manages && course.status === 'ACTIVE' ? (
        <AddLessonForm courseId={course.id} onAdded={reload} />
      ) : null}

      <CourseAssignments courseId={course.id} manages={manages} />

      {manages ? <RosterPanel courseId={course.id} canEnrol={can('course:manage')} /> : null}
      {can('course:manage') ? <CourseAdminPanel course={course} onChanged={reload} /> : null}
    </section>
  );
}

function statusBadges(lesson: LessonDto) {
  const badges = [];
  if (lesson.publicationStatus === 'PUBLISHED')
    badges.push(
      <Badge key="p" tone="ok">
        Published
      </Badge>,
    );
  else if (lesson.publicationStatus)
    badges.push(
      <Badge key="p" tone="muted">
        Draft
      </Badge>,
    );
  switch (lesson.processingStatus) {
    case 'INITIATED':
      badges.push(
        <Badge key="s" tone="warn">
          No video yet
        </Badge>,
      );
      break;
    case 'UPLOADING':
      badges.push(
        <Badge key="s" tone="warn">
          Upload not finished
        </Badge>,
      );
      break;
    case 'VERIFYING':
    case 'PROCESSING':
      badges.push(<Badge key="s">Preparing video</Badge>);
      break;
    case 'FAILED':
      badges.push(
        <Badge key="s" tone="warn">
          Video failed
        </Badge>,
      );
      break;
    case 'ABORTED':
      badges.push(
        <Badge key="s" tone="warn">
          Upload cancelled
        </Badge>,
      );
      break;
    default:
      break;
  }
  return badges;
}

function LessonList({
  course,
  manages,
  onChanged,
}: {
  course: CourseDetailDto;
  manages: boolean;
  onChanged: () => void;
}) {
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const lessons = course.lessons;

  if (lessons.length === 0) {
    return (
      <p className="empty">
        {manages
          ? 'No lessons yet. Add the first one below.'
          : 'No lessons have been published yet.'}
      </p>
    );
  }

  async function move(index: number, by: -1 | 1) {
    const ids = lessons.map((l) => l.id);
    const target = index + by;
    const moving = ids[index];
    const other = ids[target];
    if (moving === undefined || other === undefined) return;
    ids[index] = other;
    ids[target] = moving;
    await run(() => courses.reorder(course.id, ids));
    onChanged();
  }

  async function togglePublish(lesson: LessonDto) {
    await run(() =>
      lesson.publicationStatus === 'PUBLISHED'
        ? videos.unpublish(lesson.id)
        : videos.publish(lesson.id),
    );
    onChanged();
  }

  return (
    <>
      <ErrorNotice error={error} />
      <ol className="lessons">
        {lessons.map((lesson, index) => {
          const ready = !manages || lesson.processingStatus === 'READY';
          const canUpload =
            lesson.processingStatus === 'INITIATED' || lesson.processingStatus === 'UPLOADING';
          return (
            <li key={lesson.id} className="lesson">
              <div className="lesson-row">
                <span className="lesson-no">{index + 1}</span>
                <div className="lesson-main">
                  {ready ? (
                    <Link to={`/courses/${course.id}/lessons/${lesson.id}`}>{lesson.title}</Link>
                  ) : (
                    <span>{lesson.title}</span>
                  )}
                  {lesson.durationSeconds ? (
                    <span className="hint"> {formatDuration(lesson.durationSeconds)}</span>
                  ) : null}
                  {manages ? <span className="badges">{statusBadges(lesson)}</span> : null}
                </div>
                {manages ? (
                  <div className="lesson-actions">
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move ${lesson.title} up`}
                      disabled={busy || index === 0}
                      onClick={() => void move(index, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move ${lesson.title} down`}
                      disabled={busy || index === lessons.length - 1}
                      onClick={() => void move(index, 1)}
                    >
                      ↓
                    </button>
                    {canUpload ? (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setUploadFor(uploadFor === lesson.id ? null : lesson.id)}
                      >
                        {uploadFor === lesson.id ? 'Close' : 'Upload video'}
                      </button>
                    ) : null}
                    {lesson.processingStatus === 'READY' ? (
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => void togglePublish(lesson)}
                      >
                        {lesson.publicationStatus === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {uploadFor === lesson.id ? (
                <LessonUpload videoId={lesson.id} onFinished={onChanged} />
              ) : null}
            </li>
          );
        })}
      </ol>
      {manages &&
      lessons.some(
        (l) => l.processingStatus === 'VERIFYING' || l.processingStatus === 'PROCESSING',
      ) ? (
        <p className="hint">
          Videos being prepared show up as ready after a few minutes.{' '}
          <button type="button" className="link" onClick={onChanged}>
            Refresh
          </button>
        </p>
      ) : null}
    </>
  );
}

function AddLessonForm({ courseId, onAdded }: { courseId: string; onAdded: () => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const created = await run(() => courses.addLesson(courseId, title.trim(), description.trim()));
    if (created) {
      setTitle('');
      setDescription('');
      onAdded();
    }
  }

  return (
    <form className="panel" onSubmit={(e) => void onSubmit(e)} noValidate>
      <h3>Add a lesson</h3>
      <p className="hint">The lesson starts as a draft. Upload its video, then publish it.</p>
      <ErrorNotice error={error} />
      <Field
        label="Title"
        required
        maxLength={120}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <TextArea
        label="Description (optional)"
        rows={2}
        maxLength={5000}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <button type="submit" disabled={busy || !title.trim()}>
        {busy ? 'Adding…' : 'Add lesson'}
      </button>
    </form>
  );
}
