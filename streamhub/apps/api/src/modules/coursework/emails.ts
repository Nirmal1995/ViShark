import type { MailMessage } from '../../infrastructure/mailer.ts';
import { render } from '../auth/emails.ts';

const when = (date: Date) =>
  date.toLocaleString('en-IE', {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: 'Europe/Dublin',
  });

export function assignmentPublishedEmail(
  to: string,
  name: string,
  courseTitle: string,
  assignment: { title: string; dueAt: Date },
  link: string,
): MailMessage {
  return render(
    to,
    `New assignment: ${assignment.title}`,
    name,
    [
      `A new assignment was set in ${courseTitle}: ${assignment.title}.`,
      `It is due ${when(assignment.dueAt)} (Irish time).`,
    ],
    { url: link, label: 'Open the assignment' },
  );
}

export function gradeReleasedEmail(
  to: string,
  name: string,
  assignmentTitle: string,
  link: string,
  updated: boolean,
): MailMessage {
  return render(
    to,
    `${updated ? 'Updated grade' : 'Your grade'}: ${assignmentTitle}`,
    name,
    [
      updated
        ? `Your teacher updated the grade for ${assignmentTitle}.`
        : `Your work for ${assignmentTitle} has been graded.`,
      'Sign in to see your mark and the feedback.',
    ],
    { url: link, label: 'See your grade' },
  );
}
