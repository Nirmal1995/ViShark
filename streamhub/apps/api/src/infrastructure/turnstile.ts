import type { Logger } from 'pino';

/**
 * Cloudflare Turnstile check for the public forms (sign-up, teacher
 * applications). Without a secret the check is off and always passes; with
 * one, a missing, rejected or unverifiable answer fails (fail closed: if
 * Cloudflare cannot be reached, nobody gets through the form, which is
 * better than letting bots through). The token is never logged.
 */
export type BotCheck = (token: string | undefined, ip: string | undefined) => Promise<boolean>;

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function createTurnstile(options: {
  secret: string | undefined;
  logger: Logger;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): BotCheck {
  const { secret } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.logger.child({ component: 'turnstile' });
  if (!secret) return () => Promise.resolve(true);

  return async (token, ip) => {
    if (!token) return false;
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set('remoteip', ip);
    try {
      const res = await fetchImpl(VERIFY_URL, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
      });
      if (!res.ok) {
        log.warn({ event: 'turnstile.unavailable', status: res.status }, 'bot check unavailable');
        return false;
      }
      const result = (await res.json()) as { success?: unknown; 'error-codes'?: unknown };
      if (result.success === true) return true;
      log.info(
        { event: 'turnstile.rejected', codes: result['error-codes'] ?? null },
        'bot check failed',
      );
      return false;
    } catch (err) {
      log.warn(
        { event: 'turnstile.unavailable', err: (err as Error).name },
        'bot check unavailable',
      );
      return false;
    }
  };
}
