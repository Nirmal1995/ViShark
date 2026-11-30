import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App.tsx';
import { AuthProvider } from '../src/auth/AuthContext.tsx';

function api(routes: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const path = url.replace('/api/v1', '').split('?')[0] ?? '';
      const body = routes[path];
      return Promise.resolve(
        body === undefined
          ? new Response(
              JSON.stringify({ error: { code: 'NOT_FOUND', message: 'nope', requestId: 'r' } }),
              { status: 404 },
            )
          : new Response(JSON.stringify(body), { status: 200 }),
      );
    }),
  );
}

function renderAt(path: string) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AuthProvider>,
  );
}

const student = {
  id: 'u1',
  email: 's@example.com',
  displayName: 'Saoirse',
  role: 'STUDENT',
  emailVerified: true,
  mfaEnabled: false,
  createdAt: '2026-11-01T00:00:00.000Z',
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('routes', () => {
  it('sends a signed-out visitor to sign-in', async () => {
    api({ '/auth/session': { data: { authenticated: false } } });
    renderAt('/courses/abc');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows the second-factor step when the session is waiting for it', async () => {
    api({ '/auth/session': { data: { authenticated: false, mfaPending: true } } });
    renderAt('/login');
    expect(await screen.findByRole('heading', { name: 'Two-step verification' })).toBeTruthy();
  });

  it('shows a student their week and subjects, without administration links', async () => {
    api({
      '/auth/session': { data: { authenticated: true, user: student, csrfToken: 't' } },
      '/courses': {
        data: [
          {
            id: 'c1',
            title: 'Leaving Cert Biology',
            description: '',
            subject: null,
            level: 'HIGHER',
            status: 'ACTIVE',
            teachers: [{ id: 't1', displayName: 'Ms Byrne' }],
            lessonCount: 3,
            access: 'STUDENT',
            createdAt: '2026-11-01T00:00:00.000Z',
          },
        ],
        meta: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
      },
      '/users/me/agenda': {
        data: [
          {
            assignmentId: 'a1',
            courseId: 'c1',
            courseTitle: 'Leaving Cert Biology',
            title: 'Photosynthesis essay',
            dueAt: new Date().toISOString(),
            status: 'PUBLISHED',
            state: 'MISSING',
            toGrade: null,
          },
        ],
      },
      '/users/me/history': { data: [], meta: { page: 1, pageSize: 4, total: 0, totalPages: 0 } },
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'This week' })).toBeTruthy();
    expect(await screen.findByText('Photosynthesis essay')).toBeTruthy();
    expect(screen.getByText(/Not handed in/)).toBeTruthy();
    expect(await screen.findByText('Leaving Cert Biology', { selector: 'strong' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Your subjects' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'People' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New course' })).toBeNull();
  });

  it('hides the administration pages from a student', async () => {
    api({ '/auth/session': { data: { authenticated: true, user: student, csrfToken: 't' } } });
    renderAt('/admin/users');
    expect(await screen.findByRole('heading', { name: 'Not found' })).toBeTruthy();
  });

  it('rejects an invitation link without a token', async () => {
    api({ '/auth/session': { data: { authenticated: false } } });
    renderAt('/accept-invitation');
    expect(await screen.findByText(/This link is incomplete/)).toBeTruthy();
  });
});
