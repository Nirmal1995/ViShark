import { NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.tsx';

const ROLE_LABEL = { STUDENT: 'Student', TEACHER: 'Teacher', ADMIN: 'Administrator' } as const;

/** Signed-in frame: header with navigation, then the page. */
export function AppLayout() {
  const { user, can, signOut } = useAuth();
  const navigate = useNavigate();

  async function onSignOut() {
    await signOut();
    await navigate('/login', { replace: true });
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <NavLink to="/" className="brand">
          StreamHub
        </NavLink>
        <nav aria-label="Main">
          <NavLink to="/" end>
            My courses
          </NavLink>
          {can('user:manage') ? <NavLink to="/admin/users">People</NavLink> : null}
          <NavLink to="/account">Account</NavLink>
        </nav>
        <div className="who">
          {user ? (
            <span>
              {user.displayName} <small>{ROLE_LABEL[user.role]}</small>
            </span>
          ) : null}
          <button type="button" className="link" onClick={() => void onSignOut()}>
            Sign out
          </button>
        </div>
      </header>
      <main id="main" className="page">
        <Outlet />
      </main>
    </div>
  );
}

/** Frame for signed-out pages (sign-in, invitation, password reset). */
export function PublicLayout() {
  return (
    <div className="public">
      <main id="main" className="public-card">
        <p className="brand">StreamHub</p>
        <Outlet />
      </main>
    </div>
  );
}
