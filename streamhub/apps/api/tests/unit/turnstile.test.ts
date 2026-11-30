import { describe, expect, it } from 'vitest';
import { assertAddressFitsRole, isStaffAddress } from '../../src/common/staff-domain.ts';
import { createTurnstile } from '../../src/infrastructure/turnstile.ts';
import { capturingLogger, silentLogger } from '../helpers.ts';

const reply = (status: number, body: unknown) =>
  (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as typeof fetch;

describe('turnstile bot check', () => {
  it('passes everything when no secret is configured', async () => {
    const check = createTurnstile({ secret: undefined, logger: silentLogger });
    expect(await check(undefined, '1.2.3.4')).toBe(true);
  });

  it('needs a token, and Cloudflare saying success', async () => {
    let sentBody = '';
    const fetchImpl = ((_url: string, init: RequestInit) => {
      sentBody = (init.body as URLSearchParams).toString();
      return Promise.resolve(new Response(JSON.stringify({ success: true })));
    }) as unknown as typeof fetch;
    const check = createTurnstile({ secret: 's3cret', logger: silentLogger, fetchImpl });
    expect(await check(undefined, undefined)).toBe(false);
    expect(await check('tok', '1.2.3.4')).toBe(true);
    expect(sentBody).toContain('response=tok');
    expect(sentBody).toContain('remoteip=1.2.3.4');
  });

  it('fails closed on a rejection, an HTTP error or a network error, without logging secrets', async () => {
    const { logger, lines } = capturingLogger();
    const failing = [
      reply(200, { success: false, 'error-codes': ['invalid-input-response'] }),
      reply(500, {}),
      (() => Promise.reject(new Error('boom'))) as typeof fetch,
    ];
    for (const fetchImpl of failing) {
      const check = createTurnstile({ secret: 's3cret-value', logger, fetchImpl });
      expect(await check('the-token-value', undefined)).toBe(false);
    }
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain('s3cret-value');
    expect(logged).not.toContain('the-token-value');
  });
});

describe('staff address rule', () => {
  it('matches the domain exactly, not a lookalike', () => {
    expect(isStaffAddress('a@school.ie', 'school.ie')).toBe(true);
    expect(isStaffAddress('a@evilschool.ie', 'school.ie')).toBe(false);
    expect(isStaffAddress('a@school.ie.evil.com', 'school.ie')).toBe(false);
    expect(isStaffAddress('a@school.ie', undefined)).toBe(false);
  });

  it('staff need the domain, students may not use it, and no domain means no rule', () => {
    expect(() => assertAddressFitsRole('TEACHER', 'a@gmail.com', 'school.ie')).toThrow();
    expect(() => assertAddressFitsRole('STUDENT', 'a@school.ie', 'school.ie')).toThrow();
    expect(() => assertAddressFitsRole('SUPERVISOR', 'a@school.ie', 'school.ie')).not.toThrow();
    expect(() => assertAddressFitsRole('ADMIN', 'a@gmail.com', undefined)).not.toThrow();
  });
});
