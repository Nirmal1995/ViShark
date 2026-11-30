import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import type { CourseDto } from '../api/types.ts';
import { coverColour } from '../lib/covers.ts';

const LEVEL = { HIGHER: 'Higher', ORDINARY: 'Ordinary' } as const;

/**
 * A course as a copybook cover (ADR-055): the subject colour, and the white
 * name label filled in like a student would. The one bold element of the app.
 */
export function CourseCover({ course }: { course: CourseDto }) {
  const teachers = course.teachers.map((t) => t.displayName).join(', ');
  return (
    <Link
      to={`/courses/${course.id}`}
      className="cover"
      style={{ '--cover': coverColour(course.id) } as CSSProperties}
    >
      <span className="cover-top">
        {course.access === 'TEACHER' ? 'You teach this' : null}
        {course.status === 'ARCHIVED' ? 'Archived' : null}
      </span>
      <span className="cover-label">
        <span className="cover-line">
          <span className="cover-key">Subject</span>
          <strong className="cover-value">{course.title}</strong>
        </span>
        <span className="cover-line">
          <span className="cover-key">Level</span>
          <span className="cover-value">{course.level ? LEVEL[course.level] : 'All'}</span>
        </span>
        <span className="cover-line">
          <span className="cover-key">Teacher</span>
          <span className="cover-value">{teachers || 'To be assigned'}</span>
        </span>
      </span>
      <span className="cover-foot">
        {course.lessonCount} {course.lessonCount === 1 ? 'lesson' : 'lessons'}
      </span>
    </Link>
  );
}
