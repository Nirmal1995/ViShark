import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.ts';
import { HealthService } from '../../src/modules/health/health.service.ts';
import { storageOrigins, webAppHandler } from '../../src/web-app.ts';

let dir: string;
let app: Express;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'web-'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>StreamHub</title>');
  writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  writeFileSync(path.join(dir, 'favicon.svg'), '<svg/>');
  const logger = pino({ level: 'silent' });
  app = createApp({
    config: { API_BODY_LIMIT: '100kb', API_TRUST_PROXY_HOPS: 0, API_DOCS_ENABLED: false },
    logger,
    health: new HealthService([], logger),
    webApp: webAppHandler({ dir, storageOrigins: ['https://uploads.s3.eu-west-1.amazonaws.com'] }),
    version: 'test',
  });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('web app serving', () => {
  it('answers client-side routes with index.html, never cached', async () => {
    const res = await request(app).get('/courses/123').expect(200);
    expect(res.text).toContain('<title>StreamHub</title>');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('caches hashed assets for a year and other files not at all', async () => {
    const asset = await request(app).get('/assets/index-abc123.js').expect(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const icon = await request(app).get('/favicon.svg').expect(200);
    expect(icon.headers['cache-control']).toBe('no-cache');
  });

  it('sends a page CSP that allows scripts only from itself and talks to the buckets', async () => {
    const res = await request(app).get('/').expect(200);
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("connect-src 'self' https://uploads.s3.eu-west-1.amazonaws.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-src 'none'");
    expect(csp).not.toContain('challenges.cloudflare.com');
  });

  it('allows the Turnstile script and frame only when the bot check is on', async () => {
    const logger = pino({ level: 'silent' });
    const withTurnstile = createApp({
      config: { API_BODY_LIMIT: '100kb', API_TRUST_PROXY_HOPS: 0, API_DOCS_ENABLED: false },
      logger,
      health: new HealthService([], logger),
      webApp: webAppHandler({ dir, storageOrigins: [], turnstile: true }),
      version: 'test',
    });
    const csp = String(
      (await request(withTurnstile).get('/').expect(200)).headers['content-security-policy'],
    );
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(csp).toContain('frame-src https://challenges.cloudflare.com');
  });

  it('leaves /api and /health to the API, and missing files are 404', async () => {
    const api = await request(app).get('/api/v1/nothing-here').expect(404);
    expect(api.body.error.code).toBe('NOT_FOUND');
    expect(String(api.headers['content-security-policy'])).toContain("default-src 'none'");
    await request(app).get('/health/live').expect(200);
    await request(app).get('/assets/index-old.js').expect(404);
  });

  it('does not answer other methods with the page', async () => {
    await request(app).post('/login').expect(404);
  });

  it('refuses to start without a build', () => {
    expect(() => webAppHandler({ dir: path.join(dir, 'missing'), storageOrigins: [] })).toThrow(
      /index\.html/,
    );
  });
});

describe('storageOrigins', () => {
  const base = { S3_REGION: 'eu-west-1', S3_FORCE_PATH_STYLE: false, S3_ENDPOINT: undefined };

  it('uses the virtual-hosted S3 address of each bucket on AWS', () => {
    expect(
      storageOrigins({ ...base, S3_BUCKET_UPLOADS: 'up-1', S3_BUCKET_MEDIA: 'media-1' }),
    ).toEqual([
      'https://up-1.s3.eu-west-1.amazonaws.com',
      'https://media-1.s3.eu-west-1.amazonaws.com',
    ]);
  });

  it('uses the endpoint origin with path-style local storage', () => {
    expect(
      storageOrigins({
        ...base,
        S3_ENDPOINT: 'http://127.0.0.1:9000',
        S3_FORCE_PATH_STYLE: true,
        S3_BUCKET_UPLOADS: 'up',
        S3_BUCKET_MEDIA: undefined,
      }),
    ).toEqual(['http://127.0.0.1:9000']);
  });
});
