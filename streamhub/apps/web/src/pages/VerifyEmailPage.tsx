import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { auth } from '../api/endpoints.ts';
import { ErrorNotice, Loading, Notice, tokenFromHash } from '../components/ui.tsx';

/** Opened from a verification email; checks the token once. */
export function VerifyEmailPage() {
  const location = useLocation();
  const token = tokenFromHash(location.hash);
  // 'working', 'done', or the error the API answered with.
  const [state, setState] = useState<unknown>(token ? 'working' : null);
  const sent = useRef(false);

  useEffect(() => {
    // StrictMode runs effects twice in development; the token is single-use.
    if (!token || sent.current) return;
    sent.current = true;
    auth.verifyEmail(token).then(
      () => {
        setState('done');
        window.history.replaceState(null, '', location.pathname);
      },
      (err: unknown) => setState(err),
    );
  }, [token, location.pathname]);

  return (
    <>
      <h1>Email address</h1>
      {!token ? (
        <p className="notice notice-error" role="alert">
          This link is incomplete. Open it again from the email.
        </p>
      ) : state === 'working' ? (
        <Loading label="Checking your link" />
      ) : state === 'done' ? (
        <Notice>Your email address is verified.</Notice>
      ) : (
        <ErrorNotice error={state} />
      )}
      <p className="aside">
        <Link to="/login">Go to sign in</Link>
      </p>
    </>
  );
}
