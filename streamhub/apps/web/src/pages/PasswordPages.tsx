import { PASSWORD_MIN_LENGTH } from '@streamhub/contracts';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { auth } from '../api/endpoints.ts';
import { ErrorNotice, Field, Notice, tokenFromHash, useAction } from '../components/ui.tsx';

export const PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.`;

/** New password twice; used by reset, invitation and change-password. */
export function NewPasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  label = 'New password',
}: {
  password: string;
  confirm: string;
  onPassword: (value: string) => void;
  onConfirm: (value: string) => void;
  label?: string;
}) {
  return (
    <>
      <Field
        label={label}
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN_LENGTH}
        hint={PASSWORD_HINT}
        value={password}
        onChange={(e) => onPassword(e.target.value)}
      />
      <Field
        label="Repeat it"
        type="password"
        autoComplete="new-password"
        required
        value={confirm}
        onChange={(e) => onConfirm(e.target.value)}
      />
    </>
  );
}

export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH)
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (password !== confirm) return 'The two passwords do not match.';
  return null;
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const result = await run(() => auth.forgotPassword(email.trim()));
    if (result) setSent(result.message);
  }

  if (sent) {
    return (
      <>
        <h1>Check your email</h1>
        <Notice>{sent}</Notice>
        <p className="aside">
          <Link to="/login">Back to sign in</Link>
        </p>
      </>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1>Reset your password</h1>
      <p>We will email you a link to choose a new password.</p>
      <ErrorNotice error={error} />
      <Field
        label="Email"
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <button type="submit" disabled={busy || !email.trim()}>
        {busy ? 'Sending…' : 'Send the link'}
      </button>
      <p className="aside">
        <Link to="/login">Back to sign in</Link>
      </p>
    </form>
  );
}

/** Shared by /reset-password and /accept-invitation: a token from the link plus a new password. */
export function TokenPasswordForm({
  title,
  intro,
  submitLabel,
  submit,
}: {
  title: string;
  intro: string;
  submitLabel: string;
  submit: (token: string, password: string) => Promise<{ message: string }>;
}) {
  const location = useLocation();
  const [token] = useState(() => tokenFromHash(location.hash));
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, run, setError } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = passwordProblem(password, confirm);
    if (problem) {
      setError(new Error(problem));
      return;
    }
    if (!token) return;
    const result = await run(() => submit(token, password));
    if (result) {
      setDone(result.message);
      setPassword('');
      setConfirm('');
      // Drop the used token from the address bar and history.
      window.history.replaceState(null, '', location.pathname);
    }
  }

  if (!token) {
    return (
      <>
        <h1>{title}</h1>
        <p className="notice notice-error" role="alert">
          This link is incomplete. Open it again from the email, or ask for a new one.
        </p>
      </>
    );
  }

  if (done) {
    return (
      <>
        <h1>{title}</h1>
        <Notice>{done}</Notice>
        <p>
          <Link className="button" to="/login">
            Sign in
          </Link>
        </p>
      </>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1>{title}</h1>
      <p>{intro}</p>
      <ErrorNotice error={error} />
      <NewPasswordFields
        password={password}
        confirm={confirm}
        onPassword={setPassword}
        onConfirm={setConfirm}
      />
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : submitLabel}
      </button>
    </form>
  );
}

export function ResetPasswordPage() {
  return (
    <TokenPasswordForm
      title="Choose a new password"
      intro="This signs you out everywhere else."
      submitLabel="Save my new password"
      submit={auth.resetPassword}
    />
  );
}
