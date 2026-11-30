import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../api/client.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { ErrorNotice, Field, Notice, useAction } from '../components/ui.tsx';

export function LoginPage() {
  const { state, signIn, verifySecondFactor, signOut } = useAuth();
  const mfaStep = state.status === 'anonymous' && state.mfaPending;
  const sessionEnded = state.status === 'anonymous' && state.sessionEnded;

  return mfaStep ? (
    <SecondFactorForm onVerify={verifySecondFactor} onCancel={signOut} />
  ) : (
    <PasswordForm onSignIn={signIn} sessionEnded={sessionEnded} />
  );
}

function PasswordForm({
  onSignIn,
  sessionEnded,
}: {
  onSignIn: (email: string, password: string) => Promise<unknown>;
  sessionEnded: boolean;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await run(() => onSignIn(email.trim(), password));
    // The password is not kept once it has been sent.
    setPassword('');
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1>Sign in</h1>
      {sessionEnded ? <Notice>Your session ended. Please sign in again.</Notice> : null}
      <ErrorNotice error={error} />
      <Field
        label="Email"
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        label="Password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <button type="submit" disabled={busy || !email || !password}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="aside">
        <Link to="/forgot-password">Forgot your password?</Link>
      </p>
      <p className="aside">
        New here? <Link to="/register">Sign up as a student</Link> or{' '}
        <Link to="/apply">apply to teach</Link>.
      </p>
    </form>
  );
}

function SecondFactorForm({
  onVerify,
  onCancel,
}: {
  onVerify: (factor: { code: string } | { recoveryCode: string }) => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const { busy, error, run } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = value.trim();
    await run(() => onVerify(useRecovery ? { recoveryCode: trimmed } : { code: trimmed }));
    setValue('');
  }

  const expired = error instanceof ApiError && error.status === 401;

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate>
      <h1>Two-step verification</h1>
      {expired ? (
        <Notice>That sign-in took too long. Start again with your password.</Notice>
      ) : (
        <ErrorNotice error={error} />
      )}
      {useRecovery ? (
        <Field
          label="Recovery code"
          autoComplete="off"
          hint="One of the codes you saved when you turned on two-step verification. Each works once."
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      ) : (
        <Field
          label="Code from your authenticator app"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      <button type="submit" disabled={busy || !value.trim()}>
        {busy ? 'Checking…' : 'Verify'}
      </button>
      <p className="aside">
        <button
          type="button"
          className="link"
          onClick={() => {
            setUseRecovery(!useRecovery);
            setValue('');
          }}
        >
          {useRecovery ? 'Use my authenticator app' : 'Use a recovery code instead'}
        </button>
        {' · '}
        <button type="button" className="link" onClick={() => void onCancel()}>
          Cancel
        </button>
      </p>
    </form>
  );
}
