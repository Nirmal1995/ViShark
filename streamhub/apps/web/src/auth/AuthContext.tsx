import { can, type Permission } from '@streamhub/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { setCsrfToken, setSessionLostHandler } from '../api/client.ts';
import { auth } from '../api/endpoints.ts';
import type { SecondFactor, UserDto } from '../api/types.ts';

export type AuthState =
  | { status: 'loading' }
  | { status: 'anonymous'; mfaPending: boolean; sessionEnded: boolean }
  | { status: 'authenticated'; user: UserDto };

type AuthApi = {
  state: AuthState;
  user: UserDto | null;
  /** Resolves to "mfa" when a second factor is needed. */
  signIn: (email: string, password: string) => Promise<'done' | 'mfa'>;
  verifySecondFactor: (factor: SecondFactor) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  /** After change-password or MFA changes: the API issues a new CSRF token. */
  replaceCsrfToken: (token: string) => void;
  can: (permission: Permission) => boolean;
};

const AuthContext = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    const session = await auth.session();
    if (session.authenticated) {
      setCsrfToken(session.csrfToken);
      setState({ status: 'authenticated', user: session.user });
    } else {
      setCsrfToken(null);
      setState({
        status: 'anonymous',
        mfaPending: Boolean(session.mfaPending),
        sessionEnded: false,
      });
    }
  }, []);

  useEffect(() => {
    refresh().catch(() =>
      setState({ status: 'anonymous', mfaPending: false, sessionEnded: false }),
    );
    // A 401 on any authenticated call means the session ended (signed out
    // elsewhere, deactivated, expired): drop to the sign-in page and say why.
    setSessionLostHandler(() => {
      setCsrfToken(null);
      setState({ status: 'anonymous', mfaPending: false, sessionEnded: true });
    });
    return () => setSessionLostHandler(null);
  }, [refresh]);

  const signIn = useCallback(async (email: string, password: string) => {
    const result = await auth.login(email, password);
    if (result.mfaRequired) {
      setState({ status: 'anonymous', mfaPending: true, sessionEnded: false });
      return 'mfa' as const;
    }
    setCsrfToken(result.csrfToken);
    setState({ status: 'authenticated', user: result.user });
    return 'done' as const;
  }, []);

  const verifySecondFactor = useCallback(
    async (factor: SecondFactor) => {
      const { csrfToken } = await auth.verifyMfa(factor);
      setCsrfToken(csrfToken);
      await refresh();
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    try {
      await auth.logout();
    } finally {
      setCsrfToken(null);
      setState({ status: 'anonymous', mfaPending: false, sessionEnded: false });
    }
  }, []);

  const value = useMemo<AuthApi>(() => {
    const user = state.status === 'authenticated' ? state.user : null;
    return {
      state,
      user,
      signIn,
      verifySecondFactor,
      signOut,
      refresh,
      replaceCsrfToken: setCsrfToken,
      can: (permission) => (user ? can(user.role, permission) : false),
    };
  }, [state, signIn, verifySecondFactor, signOut, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
