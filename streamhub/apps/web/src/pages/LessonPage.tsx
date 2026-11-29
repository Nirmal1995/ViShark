import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError } from '../api/client.ts';
import { courses, videos } from '../api/endpoints.ts';
import { VideoPlayer } from '../components/VideoPlayer.tsx';
import { Badge, ErrorNotice, Loading, formatDuration, useLoad } from '../components/ui.tsx';
import { NotFoundPage } from './NotFoundPage.tsx';

export function LessonPage() {
  const { courseId = '', lessonId = '' } = useParams();
  const course = useLoad(() => courses.get(courseId), [courseId]);
  const playback = useLoad(() => videos.playback(lessonId), [lessonId]);
  const [resumeAt, setResumeAt] = useState<number | null>(null);

  const onPosition = useCallback(
    (seconds: number) => {
      // Best effort: a missed update only means resuming a little earlier.
      videos.saveProgress(lessonId, seconds).catch(() => undefined);
    },
    [lessonId],
  );
  const onExpired = useCallback(
    (at: number) => {
      setResumeAt(at);
      playback.reload();
    },
    [playback],
  );

  const notFound = [course.error, playback.error].some(
    (e) => e instanceof ApiError && (e.status === 404 || e.status === 400),
  );
  if (notFound) return <NotFoundPage />;
  if (course.error || playback.error) return <ErrorNotice error={course.error ?? playback.error} />;
  if (!course.data || !playback.data) return <Loading />;

  const lessons = course.data.lessons;
  const index = lessons.findIndex((l) => l.id === lessonId);
  const lesson = lessons[index];
  const previous = index > 0 ? lessons[index - 1] : undefined;
  const next = index >= 0 ? lessons[index + 1] : undefined;
  const startAt = resumeAt ?? playback.data.resumePositionSeconds;

  return (
    <section className="lesson-page">
      <p className="crumbs">
        <Link to={`/courses/${courseId}`}>{course.data.title}</Link>
      </p>
      <h1>
        {lesson?.title ?? 'Lesson'}
        {playback.data.preview ? (
          <>
            {' '}
            <Badge tone="warn">Preview: students cannot see this yet</Badge>
          </>
        ) : null}
      </h1>
      <VideoPlayer
        playback={playback.data}
        startAt={startAt}
        onPosition={onPosition}
        onExpired={onExpired}
      />
      {lesson?.description ? <p className="lead">{lesson.description}</p> : null}
      <nav className="lesson-nav" aria-label="Lessons">
        {previous ? (
          <Link to={`/courses/${courseId}/lessons/${previous.id}`}>← {previous.title}</Link>
        ) : (
          <span />
        )}
        {next ? (
          <Link to={`/courses/${courseId}/lessons/${next.id}`}>
            {next.title} {next.durationSeconds ? `(${formatDuration(next.durationSeconds)})` : ''} →
          </Link>
        ) : null}
      </nav>
    </section>
  );
}
