import type { CSSProperties } from 'react';
import { useState } from 'react';
import { Link } from 'react-router';
import { coursework, courses, library } from '../api/endpoints.ts';
import type { AgendaItemDto, HistoryEntryDto } from '../api/types.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { CourseCover } from '../components/CourseCover.tsx';
import { ErrorNotice, Loading, formatDuration, useLoad } from '../components/ui.tsx';
import { coverColour } from '../lib/covers.ts';
import { STATE_LABEL } from './CourseAssignments.tsx';

const DAY = 86_400_000;

/** Monday 00:00 (local time) of the week that contains `date`. */
export function startOfWeek(date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const weekday = (start.getDay() + 6) % 7; // Monday = 0
  start.setDate(start.getDate() - weekday);
  return start;
}

export function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

const dayName = (d: Date) => d.toLocaleDateString('en-IE', { weekday: 'short' });
const dayNumber = (d: Date) => d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short' });
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' });

/**
 * The home page (ADR-055): this week's work as a timetable strip, lessons to
 * carry on with, and the student's subjects as copybook covers.
 */
export function HomePage() {
  const { user, can } = useAuth();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const weekEnd = new Date(weekStart.getTime() + 7 * DAY);
  const agenda = useLoad(
    () => coursework.agenda(weekStart, new Date(weekEnd.getTime() - 1)),
    [weekStart.getTime()],
  );
  const subjects = useLoad(() => courses.list(), []);
  const history = useLoad(
    () => (can('history:manage-own') ? library.history(4) : Promise.resolve(null)),
    [],
  );
  const firstName = user?.displayName.split(' ')[0] ?? '';
  const lastDay = new Date(weekEnd.getTime() - DAY);

  return (
    <div className="home">
      <section aria-labelledby="week-heading">
        <div className="week-head">
          <div>
            <p className="greeting">Hello {firstName}.</p>
            <h1 id="week-heading">
              {sameDay(weekStart, startOfWeek(new Date())) ? 'This week' : 'Week'}
            </h1>
            <p className="week-range">
              {dayNumber(weekStart)} to {dayNumber(lastDay)}
            </p>
          </div>
          <div className="week-nav" role="group" aria-label="Change week">
            <button
              type="button"
              className="secondary"
              onClick={() => setWeekStart(new Date(weekStart.getTime() - 7 * DAY))}
            >
              Previous week
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setWeekStart(startOfWeek(new Date()))}
            >
              Today
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setWeekStart(new Date(weekStart.getTime() + 7 * DAY))}
            >
              Next week
            </button>
          </div>
        </div>
        <ErrorNotice error={agenda.error} />
        {agenda.data ? <WeekStrip start={weekStart} items={agenda.data} /> : <Loading />}
      </section>

      {history.data && history.data.items.length > 0 ? (
        <section aria-labelledby="carry-on-heading">
          <h2 id="carry-on-heading">Carry on watching</h2>
          <ul className="carry-on">
            {history.data.items.map((entry) => (
              <CarryOn key={entry.video.id} entry={entry} />
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="subjects-heading">
        <h2 id="subjects-heading">{can('course:manage') ? 'Courses' : 'Your subjects'}</h2>
        <ErrorNotice error={subjects.error} />
        {!subjects.data ? <Loading /> : null}
        {subjects.data && subjects.data.items.length === 0 ? (
          <p className="empty">
            {user?.role === 'TEACHER'
              ? 'You are not teaching a course yet. An administrator assigns teachers to courses.'
              : 'You are not enrolled in a subject yet. Your school enrols you once your sign-up is approved.'}
          </p>
        ) : null}
        {subjects.data && subjects.data.items.length > 0 ? (
          <ul className="cover-grid">
            {subjects.data.items.map((course) => (
              <li key={course.id}>
                <CourseCover course={course} />
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

function WeekStrip({ start, items }: { start: Date; items: AgendaItemDto[] }) {
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * DAY));
  return (
    <ol className="week" aria-label="Work due each day">
      {days.map((day) => {
        const due = items.filter((item) => sameDay(new Date(item.dueAt), day));
        const isToday = sameDay(day, today);
        return (
          <li
            key={day.toISOString()}
            className={`day${isToday ? ' today' : ''}${due.length === 0 ? ' free' : ''}`}
            aria-current={isToday ? 'date' : undefined}
          >
            <span className="day-name">
              <span className="day-text">
                {dayName(day)} <span className="day-date">{dayNumber(day)}</span>
              </span>
            </span>
            {due.length === 0 ? <span className="day-empty">Nothing due</span> : null}
            <ul className="due-list">
              {due.map((item) => (
                <li key={item.assignmentId}>
                  <Link
                    to={`/courses/${item.courseId}/assignments/${item.assignmentId}`}
                    className="due"
                    style={{ '--cover': coverColour(item.courseId) } as CSSProperties}
                  >
                    <span className="due-course">{item.courseTitle}</span>
                    <strong className="due-title">{item.title}</strong>
                    <span className="due-meta">
                      {time(item.dueAt)}
                      {item.state ? ` · ${STATE_LABEL[item.state]}` : null}
                      {item.toGrade !== null
                        ? item.status === 'DRAFT'
                          ? ' · Draft'
                          : ` · ${item.toGrade} to grade`
                        : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}

function CarryOn({ entry }: { entry: HistoryEntryDto }) {
  const { video } = entry;
  const duration = video.durationSeconds ?? 0;
  const done = entry.completed || (duration > 0 && entry.positionSeconds >= duration - 5);
  const fraction = duration > 0 ? Math.min(1, entry.positionSeconds / duration) : 0;
  const to = video.courseId ? `/courses/${video.courseId}/lessons/${video.id}` : '/';
  return (
    <li>
      <Link
        to={to}
        className="carry"
        style={{ '--cover': coverColour(video.courseId ?? video.id) } as CSSProperties}
      >
        <strong>{video.title}</strong>
        <span className="carry-meta">
          {done
            ? 'Watched'
            : duration > 0
              ? `${formatDuration(entry.positionSeconds)} of ${formatDuration(duration)}`
              : 'Started'}
        </span>
        <span className="carry-bar" aria-hidden="true">
          <span style={{ width: `${Math.round((done ? 1 : fraction) * 100)}%` }} />
        </span>
      </Link>
    </li>
  );
}
