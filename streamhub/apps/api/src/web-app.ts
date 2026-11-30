import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler, Router } from 'express';
import helmet from 'helmet';
import type { AppConfig } from './config/env.ts';

/**
 * Serves the web app's build (apps/web/dist) on the API's own origin
 * (ADR-050): one hostname, so the session cookie, the CSRF Origin check and
 * CORS all stay simple, and one container to deploy.
 *
 * - /assets/* are content-hashed by Vite: cached for a year, immutable.
 * - Every other GET that is not /api or /health and has no file extension
 *   gets index.html (client-side routes like /courses/123), never cached, so
 *   a deploy is picked up on the next page load.
 * - The page gets its own Content Security Policy. Scripts and styles only
 *   from this origin; the browser may also talk to the storage buckets,
 *   because uploads and HLS segments go straight to S3 with signed URLs.
 */
export function storageOrigins(
  config: Pick<
    AppConfig,
    'S3_ENDPOINT' | 'S3_REGION' | 'S3_FORCE_PATH_STYLE' | 'S3_BUCKET_UPLOADS' | 'S3_BUCKET_MEDIA'
  >,
): string[] {
  const buckets = [config.S3_BUCKET_UPLOADS, config.S3_BUCKET_MEDIA].filter((b): b is string =>
    Boolean(b),
  );
  if (config.S3_ENDPOINT) {
    const endpoint = new URL(config.S3_ENDPOINT);
    if (config.S3_FORCE_PATH_STYLE) return [endpoint.origin];
    return buckets.map((b) => `${endpoint.protocol}//${b}.${endpoint.host}`);
  }
  return buckets.map((b) => `https://${b}.s3.${config.S3_REGION}.amazonaws.com`);
}

export function webAppHandler(options: {
  dir: string;
  storageOrigins: readonly string[];
  /** Cloudflare Turnstile on the sign-up forms: its script and frame are allowed. */
  turnstile?: boolean;
}): RequestHandler {
  const indexFile = path.join(options.dir, 'index.html');
  if (!existsSync(indexFile)) {
    throw new Error(`WEB_APP_DIR has no index.html: ${options.dir}`);
  }
  const storage = [...options.storageOrigins];
  const challenges = options.turnstile ? ['https://challenges.cloudflare.com'] : [];

  const pageHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...challenges],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', ...storage],
        mediaSrc: ["'self'", 'blob:', ...storage],
        connectSrc: ["'self'", ...storage, ...challenges],
        frameSrc: challenges.length ? challenges : ["'none'"],
        // hls.js runs its demuxer in a worker built from a blob URL.
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        fontSrc: ["'self'"],
        // HTTPS is enforced at the edge (Cloudflare); upgrading here would
        // break local storage on plain http.
        upgradeInsecureRequests: null,
      },
    },
    // Signed storage URLs carry their own authorisation; no Referer needed.
    referrerPolicy: { policy: 'same-origin' },
  });

  const assets = express.static(options.dir, {
    index: false,
    fallthrough: true,
    setHeaders(res, filePath) {
      const hashed = filePath.includes(`${path.sep}assets${path.sep}`);
      res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });

  const router = Router();
  router.use((req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/api' || req.path.startsWith('/health')) {
      next('router');
      return;
    }
    pageHelmet(req, res, next);
  });
  router.use(assets);
  router.get(/.*/, (req, res, next) => {
    // A missing file (/assets/old-hash.js, /favicon.ico) is a 404, not the app.
    if (path.extname(req.path) !== '') {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });
  return router;
}
