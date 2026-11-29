import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  errorMessage,
  request,
  requestEnvelope,
  setCsrfToken,
  setSessionLostHandler,
} from '../src/api/client.ts';

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn((_url: string, _init?: RequestInit) =>
    Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    ),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrfToken(null);
  setSessionLostHandler(null);
});

describe('api client', () => {
  it('sends the CSRF token on state-changing requests only, same origin, JSON', async () => {
    setCsrfToken('tok-1');
    const fetch = mockFetch(200, { data: { ok: true } });
    await request('/courses', { method: 'POST', body: { title: 'Biology' } });
    await request('/courses');
    const [postUrl, post] = fetch.mock.calls[0] as [string, RequestInit];
    const [, get] = fetch.mock.calls[1] as [string, RequestInit];
    expect(postUrl).toBe('/api/v1/courses');
    expect(post.credentials).toBe('same-origin');
    expect(post.body).toBe('{"title":"Biology"}');
    expect((post.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok-1');
    expect((get.headers as Record<string, string>)['X-CSRF-Token']).toBeUndefined();
  });

  it('builds query strings and drops empty values', async () => {
    const fetch = mockFetch(200, { data: [], meta: { total: 0 } });
    const page = await requestEnvelope('/admin/users', {
      query: { role: 'TEACHER', q: '', page: 2, x: undefined },
    });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/admin/users?role=TEACHER&page=2');
    expect(page.meta).toEqual({ total: 0 });
  });

  it('turns error envelopes into ApiError with the code', async () => {
    mockFetch(409, {
      error: { code: 'UPLOAD_IN_PROGRESS', message: 'An upload is running', requestId: 'r1' },
    });
    const err = await request('/x', { method: 'POST' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'UPLOAD_IN_PROGRESS', requestId: 'r1' });
  });

  it('reports a lost session on 401, except where 401 is expected', async () => {
    const lost = vi.fn();
    setSessionLostHandler(lost);
    mockFetch(401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in', requestId: 'r' } });
    await request('/courses').catch(() => undefined);
    expect(lost).toHaveBeenCalledTimes(1);
    mockFetch(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Wrong', requestId: 'r' } });
    await request('/auth/login', { method: 'POST', expectAnonymous: true }).catch(() => undefined);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it('treats 204 as success without a body', async () => {
    mockFetch(204, undefined);
    await expect(request('/auth/logout', { method: 'POST' })).resolves.toBeUndefined();
  });

  it('says the network is down instead of a raw TypeError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const err = await request('/courses').catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });

  it('shows validation issues field by field', () => {
    const err = new ApiError(400, 'BAD_REQUEST', 'Request validation failed', [
      { location: 'body', path: 'password', message: 'Too small' },
    ]);
    expect(errorMessage(err)).toBe('password: Too small');
  });
});
