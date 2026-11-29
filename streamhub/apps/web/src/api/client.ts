/**
 * The only place that talks HTTP to the API.
 *
 * - Same origin (ADR-050): the session cookie travels on its own, and the
 *   browser sets Origin, which the API checks on every state-changing request.
 * - The CSRF token is kept in memory only (never in localStorage): the API hands
 *   it over at sign-in and in GET /auth/session, and it goes in X-CSRF-Token.
 * - Every failure becomes an ApiError with the API's error code, so pages can
 *   react to codes ("INVALID_CREDENTIALS") instead of parsing messages.
 */

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId ?? null;
  }
}

type ErrorEnvelope = {
  error?: { code?: string; message?: string; details?: unknown; requestId?: string };
};

let csrfToken: string | null = null;
let onSessionLost: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

/** Called when an authenticated request answers 401 (the session ended elsewhere). */
export function setSessionLostHandler(handler: (() => void) | null): void {
  onSessionLost = handler;
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Sign-in and the session check expect 401 and must not trigger "session lost". */
  expectAnonymous?: boolean;
};

export type Envelope<T> = { data: T; meta?: Record<string, unknown> };

function buildUrl(path: string, query: RequestOptions['query']): string {
  const url = `${API_BASE}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

/** Full response envelope (data plus meta, for paginated lists). */
export async function requestEnvelope<T>(
  path: string,
  options: RequestOptions = {},
): Promise<Envelope<T>> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach StreamHub. Check your connection.');
  }

  if (response.status === 204) return { data: undefined as T };

  const text = await response.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!response.ok) {
    const error = (json as ErrorEnvelope | null)?.error;
    if (response.status === 401 && !options.expectAnonymous) onSessionLost?.();
    throw new ApiError(
      response.status,
      error?.code ?? `HTTP_${response.status}`,
      error?.message ?? 'Something went wrong. Please try again.',
      error?.details,
      error?.requestId,
    );
  }
  return (json ?? { data: undefined }) as Envelope<T>;
}

/** Just the data. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return (await requestEnvelope<T>(path, options)).data;
}

/** A readable message for any error a page catches. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const issues = validationIssues(err);
    if (issues.length > 0) return issues.join(' ');
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}

/** Field messages from a 400 validation answer ("password: too short"). */
export function validationIssues(err: ApiError): string[] {
  const issues = err.details as { path?: string; message?: string }[] | undefined;
  if (err.status !== 400 || !Array.isArray(issues)) return [];
  return issues
    .map((issue) => (issue.path ? `${issue.path}: ${issue.message ?? ''}` : (issue.message ?? '')))
    .filter(Boolean);
}
