import { NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext.tsx';
import { ROLE_LABEL } from '../lib/labels.ts';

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
          {can('course:read') ? (
            <>
              <NavLink to="/" end>
                Home
              </NavLink>
              <NavLink to="/courses">{can('course:manage') ? 'Courses' : 'My courses'}</NavLink>
            </>
          ) : null}
          {can('registration:review') ? <NavLink to="/admin/sign-ups">Sign-ups</NavLink> : null}
          {can('course:manage') ? <NavLink to="/admin/packs">Packs</NavLink> : null}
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
export function PublicLayout({ wide = false }: { wide?: boolean }) {
  return (
    <div className="public">
      <main id="main" className={wide ? 'public-card public-card-wide' : 'public-card'}>
        <p className="brand">StreamHub</p>
        <Outlet />
      </main>
    </div>
  );
}
