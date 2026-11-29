import { MAX_PART_URLS_PER_REQUEST } from '@streamhub/contracts';
import type { UploadSessionDto } from '../api/types.ts';

/**
 * Uploads a file straight to S3 in parts with pre-signed URLs (ADR-044): the
 * bytes never pass through the API, so a 2 GB lesson does not tie up the
 * server. The API only hands out URLs and checks the finished upload.
 *
 * - every part except the last is exactly partSizeBytes (the API's rule)
 * - a few parts in flight at once, each retried with a short backoff
 * - URLs are fetched in batches when the session did not include them all,
 *   and fetched again when they are about to expire
 * - S3 returns each part's ETag in a response header (the bucket's CORS rule
 *   exposes it); the API needs all of them to complete the upload
 */

export type PartUrl = { partNumber: number; url: string };

export type UploadDeps = {
  /** PUT one part; resolves to the ETag header. */
  putPart: (
    url: string,
    body: Blob,
    onProgress: (sentBytes: number) => void,
    signal: AbortSignal,
  ) => Promise<string>;
  /** More URLs from the API (at most 100 part numbers per call). */
  partUrls: (partNumbers: number[]) => Promise<{ parts: PartUrl[]; urlsExpireAt: string }>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type UploadOptions = {
  concurrency?: number;
  retries?: number;
  signal: AbortSignal;
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
};

/** Refresh URLs that expire within this window rather than risk a 403 mid-part. */
const EXPIRY_MARGIN_MS = 60_000;

export function partRange(
  partNumber: number,
  partSize: number,
  fileSize: number,
): [number, number] {
  const start = (partNumber - 1) * partSize;
  return [start, Math.min(start + partSize, fileSize)];
}

export async function uploadParts(
  file: Blob,
  session: Pick<UploadSessionDto, 'partSizeBytes' | 'partCount' | 'parts' | 'urlsExpireAt'>,
  deps: UploadDeps,
  options: UploadOptions,
): Promise<{ partNumber: number; etag: string }[]> {
  const now = deps.now ?? Date.now;
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const concurrency = options.concurrency ?? 3;
  const retries = options.retries ?? 3;

  const urls = new Map<number, string>(session.parts.map((p) => [p.partNumber, p.url]));
  let urlsExpireAt = Date.parse(session.urlsExpireAt);
  const sentPerPart = new Map<number, number>();
  const etags = new Map<number, string>();

  const report = () => {
    let sent = 0;
    for (const bytes of sentPerPart.values()) sent += bytes;
    options.onProgress?.(Math.min(sent, file.size), file.size);
  };

  // One refresh at a time; concurrent workers wait for the same request.
  let refreshing: Promise<void> | null = null;
  const fetchUrls = (partNumbers: number[]) => {
    refreshing ??= (async () => {
      try {
        for (let i = 0; i < partNumbers.length; i += MAX_PART_URLS_PER_REQUEST) {
          const batch = partNumbers.slice(i, i + MAX_PART_URLS_PER_REQUEST);
          const result = await deps.partUrls(batch);
          for (const p of result.parts) urls.set(p.partNumber, p.url);
          urlsExpireAt = Date.parse(result.urlsExpireAt);
        }
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  };

  const pending = Array.from({ length: session.partCount }, (_, i) => i + 1);
  const remaining = () => pending.filter((n) => !etags.has(n));

  async function urlFor(partNumber: number): Promise<string> {
    if (urlsExpireAt - now() < EXPIRY_MARGIN_MS) {
      urls.clear();
    }
    if (!urls.has(partNumber)) {
      // Fetch this part and the next ones still missing, in one go.
      const wanted = remaining().filter((n) => n >= partNumber && !urls.has(n));
      await fetchUrls(wanted.length > 0 ? wanted : [partNumber]);
    }
    const url = urls.get(partNumber);
    if (!url) throw new Error(`No upload URL for part ${partNumber}`);
    return url;
  }

  async function sendPart(partNumber: number) {
    const [start, end] = partRange(partNumber, session.partSizeBytes, file.size);
    const body = file.slice(start, end);
    for (let attempt = 0; ; attempt += 1) {
      options.signal.throwIfAborted();
      try {
        const url = await urlFor(partNumber);
        const etag = await deps.putPart(
          url,
          body,
          (sent) => {
            sentPerPart.set(partNumber, sent);
            report();
          },
          options.signal,
        );
        if (!etag) throw new Error(`Part ${partNumber}: the storage did not return an ETag`);
        etags.set(partNumber, etag);
        sentPerPart.set(partNumber, end - start);
        report();
        return;
      } catch (err) {
        sentPerPart.set(partNumber, 0);
        report();
        if (options.signal.aborted || attempt >= retries) throw err;
        // A 403 usually means the URL expired: get a fresh one on the retry.
        if (err instanceof PartUploadError && err.status === 403) urls.delete(partNumber);
        await sleep(500 * 2 ** attempt);
      }
    }
  }

  let next = 0;
  async function worker() {
    while (next < pending.length) {
      const partNumber = pending[next];
      next += 1;
      if (partNumber !== undefined) await sendPart(partNumber);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));

  return pending.map((partNumber) => ({ partNumber, etag: etags.get(partNumber) ?? '' }));
}

export class PartUploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'PartUploadError';
    this.status = status;
  }
}

/** Browser PUT with upload progress (fetch cannot report upload progress). */
export function xhrPutPart(
  url: string,
  body: Blob,
  onProgress: (sentBytes: number) => void,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.upload.onprogress = (event) => onProgress(event.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.getResponseHeader('ETag') ?? '');
      else reject(new PartUploadError(xhr.status, `Upload of a part failed (HTTP ${xhr.status})`));
    };
    xhr.onerror = () => reject(new PartUploadError(0, 'Network error while uploading'));
    const onAbort = () => xhr.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    xhr.onloadend = () => signal.removeEventListener('abort', onAbort);
    xhr.send(body);
  });
}
