import type { Permission } from '@streamhub/shared';
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './auth/AuthContext.tsx';
import { AppLayout, PublicLayout } from './components/Layout.tsx';
import { Loading } from './components/ui.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import { AssignmentPage } from './pages/AssignmentPage.tsx';
import { AcceptInvitationPage } from './pages/AcceptInvitationPage.tsx';
import { AdminUsersPage } from './pages/admin/AdminUsersPage.tsx';
import { PacksPage } from './pages/admin/PacksPage.tsx';
import { SignupsPage } from './pages/admin/SignupsPage.tsx';
import { ApplyPage } from './pages/ApplyPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';
import { CoursePage } from './pages/CoursePage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { CoursesPage } from './pages/CoursesPage.tsx';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/PasswordPages.tsx';
import { LessonPage } from './pages/LessonPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { VerifyEmailPage } from './pages/VerifyEmailPage.tsx';

/** Signed-in pages; sends everyone else to /login and back here afterwards. */
function RequireAuth({ children, permission }: { children: ReactNode; permission?: Permission }) {
  const { state, can } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (permission && !can(permission)) return <NotFoundPage />;
  return children;
}

/** Home: courses for those who have them; supervisors start at the sign-up queue. */
function Home() {
  const { can } = useAuth();
  if (!can('course:read') && can('registration:review')) {
    return <Navigate to="/admin/sign-ups" replace />;
  }
  return <HomePage />;
}

/** Signed-out pages; a signed-in user goes to their courses instead. */
function AnonymousOnly({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'authenticated') {
    const from = (location.state as { from?: unknown } | null)?.from;
    // Only paths inside this app: never an absolute URL from somewhere else.
    const target =
      typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/';
    return <Navigate to={target} replace />;
  }
  return children;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route
          path="/login"
          element={
            <AnonymousOnly>
              <LoginPage />
            </AnonymousOnly>
          }
        />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route
          path="/apply"
          element={
            <AnonymousOnly>
              <ApplyPage />
            </AnonymousOnly>
          }
        />
      </Route>
      <Route element={<PublicLayout wide />}>
        <Route
          path="/register"
          element={
            <AnonymousOnly>
              <RegisterPage />
            </AnonymousOnly>
          }
        />
      </Route>
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route path="/courses" element={<CoursesPage />} />
        <Route path="/courses/:courseId" element={<CoursePage />} />
        <Route path="/courses/:courseId/lessons/:lessonId" element={<LessonPage />} />
        <Route path="/courses/:courseId/assignments/:assignmentId" element={<AssignmentPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route
          path="/admin/users"
          element={
            <RequireAuth permission="user:manage">
              <AdminUsersPage />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/sign-ups"
          element={
            <RequireAuth permission="registration:review">
              <SignupsPage />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/packs"
          element={
            <RequireAuth permission="course:manage">
              <PacksPage />
            </RequireAuth>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
