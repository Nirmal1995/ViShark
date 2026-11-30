import type { MailMessage } from '../../infrastructure/mailer.ts';

/**
 * Email templates. Links put the token in the URL fragment (#token=...),
 * not the query string: fragments are never sent to servers, so the token
 * does not end up in web server logs, proxy logs or Referer headers.
 */
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch,
  );

export function render(
  to: string,
  subject: string,
  name: string,
  paragraphs: string[],
  link?: { url: string; label: string },
): MailMessage {
  const text = [
    `Hi ${name},`,
    '',
    ...paragraphs.flatMap((p) => [p, '']),
    ...(link ? [link.url, ''] : []),
    'StreamHub',
  ].join('\n');
  const html = [
    `<p>Hi ${escapeHtml(name)},</p>`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    ...(link ? [`<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>`] : []),
    '<p>StreamHub</p>',
  ].join('\n');
  return { to, subject, text, html };
}

export function verificationEmail(
  to: string,
  name: string,
  webOrigin: string,
  token: string,
  ttlHours: number,
  awaitingReview = false,
): MailMessage {
  return render(
    to,
    'Verify your StreamHub email address',
    name,
    [
      `Please confirm your email address to finish creating your account. The link expires in ${ttlHours} hours.`,
      ...(awaitingReview
        ? [
            'Once it is confirmed, a member of staff reviews your sign-up. We will email you when your courses are ready.',
          ]
        : []),
    ],
    { url: `${webOrigin}/verify-email#token=${token}`, label: 'Verify my email address' },
  );
}

export function alreadyRegisteredEmail(to: string, name: string, webOrigin: string): MailMessage {
  return render(
    to,
    'Someone tried to register with your email',
    name,
    [
      'Someone (perhaps you) tried to create a new StreamHub account with this email address, but you already have an account.',
      'If it was you, sign in or reset your password. If not, you can ignore this email; nothing has changed.',
    ],
    { url: `${webOrigin}/login`, label: 'Sign in' },
  );
}

export function passwordResetEmail(
  to: string,
  name: string,
  webOrigin: string,
  token: string,
  ttlMinutes: number,
): MailMessage {
  return render(
    to,
    'Reset your StreamHub password',
    name,
    [
      `Use the link below to choose a new password. It works once and expires in ${ttlMinutes} minutes.`,
      'If you did not ask for this, ignore this email; your password has not changed.',
    ],
    { url: `${webOrigin}/reset-password#token=${token}`, label: 'Choose a new password' },
  );
}

export function passwordChangedEmail(to: string, name: string): MailMessage {
  return render(to, 'Your StreamHub password was changed', name, [
    'Your password was just changed and all other sessions were signed out.',
    'If this was not you, reset your password immediately and contact support.',
  ]);
}

export function accountDeactivatedEmail(to: string, name: string): MailMessage {
  return render(to, 'Your StreamHub account was deactivated', name, [
    'Your account has been deactivated and all sessions were signed out.',
    'If this was not you, contact support.',
  ]);
}

export function mfaEnabledEmail(to: string, name: string): MailMessage {
  return render(to, 'Two-factor authentication is on', name, [
    'Two-factor authentication was turned on for your account. Signing in now also needs a code from your authenticator app.',
    'Keep your recovery codes somewhere safe. If this was not you, contact support immediately.',
  ]);
}

export function mfaDisabledEmail(to: string, name: string): MailMessage {
  return render(to, 'Two-factor authentication was turned off', name, [
    'Two-factor authentication was turned off for your account.',
    'If this was not you, change your password and contact support immediately.',
  ]);
}

export function recoveryCodeUsedEmail(to: string, name: string, remaining: number): MailMessage {
  return render(to, 'A recovery code was used to sign in', name, [
    `A recovery code was just used to sign in to your account. You have ${remaining} unused recovery codes left.`,
    'If this was not you, change your password and contact support immediately.',
  ]);
}

export function recoveryCodesRegeneratedEmail(to: string, name: string): MailMessage {
  return render(to, 'New recovery codes were created', name, [
    'New two-factor recovery codes were created for your account. The old ones no longer work.',
    'If this was not you, change your password and contact support immediately.',
  ]);
}

const ROLE_NAMES = {
  STUDENT: 'a student',
  TEACHER: 'a teacher',
  SUPERVISOR: 'a supervisor',
  ADMIN: 'an administrator',
} as const;

export function invitationEmail(
  to: string,
  name: string,
  role: keyof typeof ROLE_NAMES,
  webOrigin: string,
  token: string,
  ttlHours: number,
  loginEmail?: string,
): MailMessage {
  return render(
    to,
    'You have been invited to StreamHub',
    name,
    [
      `You have been invited to StreamHub as ${ROLE_NAMES[role]}. Choose a password to activate your account.`,
      ...(loginEmail && loginEmail !== to
        ? [`You will sign in with your school address, ${loginEmail}, not this one.`]
        : []),
      `The link works once and expires in ${ttlHours} hours. If it expires, ask your administrator to send a new one.`,
    ],
    { url: `${webOrigin}/accept-invitation#token=${token}`, label: 'Choose my password' },
  );
}

export function signupApprovedEmail(
  to: string,
  name: string,
  webOrigin: string,
  courseTitles: string[],
): MailMessage {
  return render(
    to,
    'Your StreamHub sign-up is approved',
    name,
    [
      'Your sign-up has been approved and your account is active.',
      ...(courseTitles.length ? [`You are enrolled in: ${courseTitles.join(', ')}.`] : []),
    ],
    { url: `${webOrigin}/login`, label: 'Sign in' },
  );
}

export function signupRejectedEmail(to: string, name: string, reason: string): MailMessage {
  return render(to, 'Your StreamHub sign-up', name, [
    'Your sign-up was not approved, and the account has been removed.',
    ...(reason ? [`Reason given: ${reason}`] : []),
    'You are welcome to sign up again or reply to the school if you think this is a mistake.',
  ]);
}

export function teacherApplicationReceivedEmail(to: string, name: string): MailMessage {
  return render(to, 'We received your application to teach', name, [
    'Thank you for applying to teach on StreamHub. The principal reviews every application.',
    'If it is approved, you will get an email here with a link to activate your school account. We never send passwords by email.',
  ]);
}

export function teacherApplicationRejectedEmail(
  to: string,
  name: string,
  reason: string,
): MailMessage {
  return render(to, 'Your application to teach on StreamHub', name, [
    'Thank you for your interest. Your application was not successful this time.',
    ...(reason ? [`Reason given: ${reason}`] : []),
  ]);
}
