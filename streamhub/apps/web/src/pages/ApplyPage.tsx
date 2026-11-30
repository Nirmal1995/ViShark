import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { signup } from '../api/endpoints.ts';
import { Turnstile } from '../components/Turnstile.tsx';
import {
  ErrorNotice,
  Field,
  Loading,
  Notice,
  TextArea,
  useAction,
  useLoad,
} from '../components/ui.tsx';

/**
 * Teacher application (ADR-053). The principal reviews it; approval creates
 * a school account and an activation link goes to the address given here.
 */
export function ApplyPage() {
  const { data: options, error: loadError } = useLoad(() => signup.options(), []);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subjects, setSubjects] = useState('');
  const [message, setMessage] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [challenge, setChallenge] = useState(0);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();

  if (loadError) return <ErrorNotice error={loadError} />;
  if (!options) return <Loading />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const result = await run(() =>
      signup.applyToTeach({
        name: name.trim(),
        email: email.trim(),
        subjects: subjects.trim(),
        message: message.trim(),
        ...(token ? { turnstileToken: token } : {}),
      }),
    );
    if (result) setDone(true);
    else setChallenge((n) => n + 1);
  }

  if (done) {
    return (
      <>
        <h1>Application sent</h1>
        <Notice>
          Thank you. The principal reviews every application. If yours is approved, you get an email
          at {email.trim()} with a link to activate your school account.
        </Notice>
        <p className="aside">
          <Link to="/login">Back to sign in</Link>
        </p>
      </>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1>Apply to teach</h1>
      <p className="hint">
        If you are approved, you get a school email address to sign in with. We never send passwords
        by email.
      </p>
      <ErrorNotice error={error} />
      <Field
        label="Full name"
        autoComplete="name"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Field
        label="Personal email"
        type="email"
        autoComplete="email"
        required
        hint="Where we send the outcome and, if approved, your activation link."
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        label="Subjects you teach"
        required
        value={subjects}
        onChange={(e) => setSubjects(e.target.value)}
      />
      <TextArea
        label="Anything else (optional)"
        rows={4}
        maxLength={2000}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      {options.turnstileSiteKey ? (
        <Turnstile siteKey={options.turnstileSiteKey} onToken={setToken} resetKey={challenge} />
      ) : null}
      <button
        type="submit"
        disabled={
          busy ||
          (Boolean(options.turnstileSiteKey) && !token) ||
          !name.trim() ||
          !email.trim() ||
          subjects.trim().length < 2
        }
      >
        {busy ? 'Sending…' : 'Send application'}
      </button>
      <p className="aside">
        <Link to="/login">Back to sign in</Link>
      </p>
    </form>
  );
}
