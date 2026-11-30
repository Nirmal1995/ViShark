import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { auth, signup } from '../api/endpoints.ts';
import type { PublicCatalogueDto, RegistrationOptionsDto } from '../api/types.ts';
import { Turnstile } from '../components/Turnstile.tsx';
import { ErrorNotice, Field, Loading, Notice, useAction, useLoad } from '../components/ui.tsx';
import { LEVEL_LABEL } from './CoursesPage.tsx';

/**
 * Student sign-up (ADR-053): pick a pack, individual courses, or both; then
 * the account details. A member of staff approves the sign-up, which enrols
 * the student; until then the account cannot sign in.
 */
export function RegisterPage() {
  const { data, error } = useLoad(() => Promise.all([signup.options(), signup.catalogue()]), []);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading />;
  const [options, catalogue] = data;
  if (!options.open) {
    return (
      <>
        <h1>Sign up</h1>
        <Notice>
          Sign-up is closed. Your school creates accounts; ask them for an invitation.
        </Notice>
        <p className="aside">
          <Link to="/login">Back to sign in</Link>
        </p>
      </>
    );
  }
  return <RegisterForm options={options} catalogue={catalogue} />;
}

function RegisterForm({
  options,
  catalogue,
}: {
  options: RegistrationOptionsDto;
  catalogue: PublicCatalogueDto;
}) {
  const [packId, setPackId] = useState('');
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [challenge, setChallenge] = useState(0);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();

  const inPack = new Set(catalogue.packs.find((p) => p.id === packId)?.courses.map((c) => c.id));
  const chosen = courseIds.filter((id) => !inPack.has(id));
  const needsChoice = options.approval && !packId && chosen.length === 0;
  const needsToken = Boolean(options.turnstileSiteKey) && !token;

  function toggle(id: string) {
    setCourseIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const result = await run(() =>
      auth.register({
        displayName: displayName.trim(),
        email: email.trim(),
        password,
        ...(options.approval ? { courseIds: chosen, ...(packId ? { packId } : {}) } : {}),
        ...(token ? { turnstileToken: token } : {}),
      }),
    );
    setPassword('');
    if (result) setDone(true);
    else setChallenge((n) => n + 1);
  }

  if (done) {
    return (
      <>
        <h1>Check your email</h1>
        <Notice>
          We sent a link to {email.trim()}. Confirm your address
          {options.approval
            ? ', then a member of staff reviews your sign-up. We email you when your courses are ready.'
            : ', then sign in.'}
        </Notice>
        <p className="aside">
          <Link to="/login">Back to sign in</Link>
        </p>
      </>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1>Sign up</h1>
      {options.approval ? (
        <>
          {catalogue.packs.length > 0 ? (
            <fieldset className="choices">
              <legend>Choose a pack</legend>
              <label className="choice">
                <input
                  type="radio"
                  name="pack"
                  checked={packId === ''}
                  onChange={() => setPackId('')}
                />
                <span>No pack, I will pick subjects</span>
              </label>
              {catalogue.packs.map((pack) => (
                <label key={pack.id} className="choice">
                  <input
                    type="radio"
                    name="pack"
                    checked={packId === pack.id}
                    onChange={() => setPackId(pack.id)}
                  />
                  <span>
                    <strong>{pack.title}</strong>
                    <small>{pack.courses.map((c) => c.title).join(', ')}</small>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          <fieldset className="choices">
            <legend>{packId ? 'Add subjects (optional)' : 'Pick your subjects'}</legend>
            {catalogue.courses.length === 0 ? <p className="hint">No courses yet.</p> : null}
            {catalogue.courses.map((course) => (
              <label key={course.id} className="choice">
                <input
                  type="checkbox"
                  checked={inPack.has(course.id) || courseIds.includes(course.id)}
                  disabled={inPack.has(course.id)}
                  onChange={() => toggle(course.id)}
                />
                <span>
                  <strong>{course.title}</strong>
                  <small>
                    {[
                      course.subject,
                      course.level ? LEVEL_LABEL[course.level] : null,
                      course.teachers.length ? `with ${course.teachers.join(', ')}` : null,
                      inPack.has(course.id) ? 'in your pack' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
        </>
      ) : null}

      <h2>Your details</h2>
      <ErrorNotice error={error} />
      <Field
        label="Full name"
        autoComplete="name"
        required
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
      />
      <Field
        label="Email"
        type="email"
        autoComplete="email"
        required
        hint="Your own address. You sign in with it."
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        minLength={12}
        hint="At least 12 characters. A short sentence works well."
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {options.turnstileSiteKey ? (
        <Turnstile siteKey={options.turnstileSiteKey} onToken={setToken} resetKey={challenge} />
      ) : null}
      <button
        type="submit"
        disabled={
          busy || needsChoice || needsToken || !displayName.trim() || !email.trim() || !password
        }
      >
        {busy ? 'Signing up…' : 'Sign up'}
      </button>
      {needsChoice ? <p className="hint">Choose a pack or at least one subject.</p> : null}
      <p className="aside">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
      <p className="aside">
        Want to teach? <Link to="/apply">Apply here</Link>
      </p>
    </form>
  );
}
