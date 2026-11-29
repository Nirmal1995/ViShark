import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { auth } from '../api/endpoints.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { ErrorNotice, Field, Notice, useAction } from '../components/ui.tsx';
import { NewPasswordFields, passwordProblem } from './PasswordPages.tsx';

export function AccountPage() {
  const { user, can } = useAuth();
  if (!user) return null;
  return (
    <section>
      <h1>Account</h1>
      <dl className="facts">
        <dt>Name</dt>
        <dd>{user.displayName}</dd>
        <dt>Email</dt>
        <dd>{user.email}</dd>
      </dl>
      <ChangePasswordForm />
      {can('mfa:manage-own') ? <TwoStepPanel enabled={user.mfaEnabled} /> : null}
    </section>
  );
}

function ChangePasswordForm() {
  const { replaceCsrfToken } = useAuth();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, run, setError } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setDone(false);
    const problem = passwordProblem(password, confirm);
    if (problem) {
      setError(new Error(problem));
      return;
    }
    const result = await run(() => auth.changePassword(current, password));
    if (result) {
      replaceCsrfToken(result.csrfToken);
      setCurrent('');
      setPassword('');
      setConfirm('');
      setDone(true);
    }
  }

  return (
    <form className="panel" onSubmit={(e) => void onSubmit(e)} noValidate>
      <h2>Change password</h2>
      <p className="hint">This signs you out on every other device.</p>
      <ErrorNotice error={error} />
      {done ? <Notice>Your password has been changed.</Notice> : null}
      <Field
        label="Current password"
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
      />
      <NewPasswordFields
        password={password}
        confirm={confirm}
        onPassword={setPassword}
        onConfirm={setConfirm}
      />
      <button type="submit" disabled={busy || !current}>
        Change password
      </button>
    </form>
  );
}

function TwoStepPanel({ enabled }: { enabled: boolean }) {
  const { refresh, replaceCsrfToken } = useAuth();
  const [step, setStep] = useState<'idle' | 'confirm-password' | 'scan' | 'codes'>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (!setup) return;
    // Drawn here in the browser: the secret never goes to a third-party QR service.
    QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 200 }).then(setQr, () => setQr(null));
  }, [setup]);

  async function begin(event: FormEvent) {
    event.preventDefault();
    const result = await run(() => auth.mfaSetup(password));
    setPassword('');
    if (result) {
      setSetup(result);
      setStep('scan');
    }
  }

  async function confirmCode(event: FormEvent) {
    event.preventDefault();
    const result = await run(() => auth.mfaEnable(code.trim()));
    setCode('');
    if (result) {
      replaceCsrfToken(result.csrfToken);
      setRecoveryCodes(result.recoveryCodes);
      setSetup(null);
      setStep('codes');
    }
  }

  async function disable(event: FormEvent) {
    event.preventDefault();
    const done = await run(async () => {
      await auth.mfaDisable(password, code.trim());
      return true;
    });
    setPassword('');
    setCode('');
    if (done) await refresh();
  }

  if (step === 'codes') {
    return (
      <div className="panel">
        <h2>Two-step verification is on</h2>
        <p>
          Save these recovery codes somewhere safe (a password manager). Each one signs you in once
          if you lose your phone. They are not shown again.
        </p>
        <ul className="codes">
          {recoveryCodes.map((c) => (
            <li key={c}>
              <code>{c}</code>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => {
            setRecoveryCodes([]);
            setStep('idle');
            void refresh();
          }}
        >
          I have saved them
        </button>
      </div>
    );
  }

  if (enabled) {
    return (
      <form className="panel" onSubmit={(e) => void disable(e)} noValidate>
        <h2>Two-step verification</h2>
        <Notice>On. Signing in asks for a code from your authenticator app.</Notice>
        <ErrorNotice error={error} />
        <details>
          <summary>Turn it off</summary>
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Field
            label="Current code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button
            type="submit"
            className="secondary"
            disabled={busy || !password || code.trim().length !== 6}
          >
            Turn off two-step verification
          </button>
        </details>
      </form>
    );
  }

  return (
    <div className="panel">
      <h2>Two-step verification</h2>
      <p className="hint">
        Protects your account with a code from an authenticator app as well as your password.
      </p>
      <ErrorNotice error={error} />
      {step === 'idle' ? (
        <button type="button" onClick={() => setStep('confirm-password')}>
          Set up two-step verification
        </button>
      ) : null}
      {step === 'confirm-password' ? (
        <form onSubmit={(e) => void begin(e)} noValidate>
          <Field
            label="Confirm your password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="submit" disabled={busy || !password}>
            Continue
          </button>
        </form>
      ) : null}
      {step === 'scan' && setup ? (
        <form onSubmit={(e) => void confirmCode(e)} noValidate>
          <p>Scan this with your authenticator app, then type the 6-digit code it shows.</p>
          {qr ? (
            <img
              className="qr"
              src={qr}
              alt="QR code for your authenticator app"
              width={200}
              height={200}
            />
          ) : null}
          <p className="hint">
            Cannot scan? Enter this key by hand: <code className="secret">{setup.secret}</code>
          </p>
          <Field
            label="Code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button type="submit" disabled={busy || code.trim().length !== 6}>
            Turn on
          </button>
        </form>
      ) : null}
    </div>
  );
}
