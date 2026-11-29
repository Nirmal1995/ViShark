import { describe, expect, it, vi } from 'vitest';
import { PartUploadError, partRange, uploadParts } from '../src/lib/multipart.ts';

const MB = 1024 * 1024;
const future = () => new Date(Date.now() + 15 * 60_000).toISOString();

function file(bytes: number) {
  return new Blob([new Uint8Array(bytes)]);
}

describe('partRange', () => {
  it('cuts equal parts and a short last part', () => {
    expect(partRange(1, 5 * MB, 12 * MB)).toEqual([0, 5 * MB]);
    expect(partRange(3, 5 * MB, 12 * MB)).toEqual([10 * MB, 12 * MB]);
  });
});

describe('uploadParts', () => {
  it('uploads every part once with its own slice and returns the ETags in order', async () => {
    const sizes = new Map<number, number>();
    const putPart = vi.fn((url: string, body: Blob, onProgress: (n: number) => void) => {
      const n = Number(url.split('/').pop());
      sizes.set(n, body.size);
      onProgress(body.size);
      return Promise.resolve(`"etag-${n}"`);
    });
    const progress: number[] = [];
    const parts = await uploadParts(
      file(12 * MB),
      {
        partSizeBytes: 5 * MB,
        partCount: 3,
        parts: [1, 2, 3].map((n) => ({ partNumber: n, url: `https://s3/part/${n}` })),
        urlsExpireAt: future(),
      },
      { putPart, partUrls: vi.fn() },
      { signal: new AbortController().signal, onProgress: (sent) => progress.push(sent) },
    );
    expect(parts).toEqual([
      { partNumber: 1, etag: '"etag-1"' },
      { partNumber: 2, etag: '"etag-2"' },
      { partNumber: 3, etag: '"etag-3"' },
    ]);
    expect([...sizes.entries()].sort()).toEqual([
      [1, 5 * MB],
      [2, 5 * MB],
      [3, 2 * MB],
    ]);
    expect(progress.at(-1)).toBe(12 * MB);
  });

  it('asks the API for URLs it was not given, in batches of at most 100', async () => {
    const partUrls = vi.fn((numbers: number[]) =>
      Promise.resolve({
        parts: numbers.map((n) => ({ partNumber: n, url: `https://s3/part/${n}` })),
        urlsExpireAt: future(),
      }),
    );
    const putPart = vi.fn((url: string) => Promise.resolve(`"${url.split('/').pop()}"`));
    const parts = await uploadParts(
      file(250),
      { partSizeBytes: 1, partCount: 250, parts: [], urlsExpireAt: future() },
      { putPart, partUrls },
      { signal: new AbortController().signal, concurrency: 1 },
    );
    expect(parts).toHaveLength(250);
    expect(partUrls.mock.calls.every(([batch]) => batch.length <= 100)).toBe(true);
    expect(new Set(partUrls.mock.calls.flatMap(([batch]) => batch)).size).toBe(250);
  });

  it('retries a failed part, and fetches a fresh URL after a 403', async () => {
    let calls = 0;
    const putPart = vi.fn((_url: string) => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new PartUploadError(403, 'expired'))
        : Promise.resolve('"e1"');
    });
    const partUrls = vi.fn(() =>
      Promise.resolve({
        parts: [{ partNumber: 1, url: 'https://s3/fresh' }],
        urlsExpireAt: future(),
      }),
    );
    const parts = await uploadParts(
      file(10),
      {
        partSizeBytes: 10,
        partCount: 1,
        parts: [{ partNumber: 1, url: 'https://s3/old' }],
        urlsExpireAt: future(),
      },
      { putPart, partUrls, sleep: () => Promise.resolve() },
      { signal: new AbortController().signal },
    );
    expect(parts).toEqual([{ partNumber: 1, etag: '"e1"' }]);
    expect(partUrls).toHaveBeenCalledWith([1]);
    expect(putPart.mock.calls[1]?.[0]).toBe('https://s3/fresh');
  });

  it('refreshes URLs that are about to expire before using them', async () => {
    const partUrls = vi.fn(() =>
      Promise.resolve({
        parts: [{ partNumber: 1, url: 'https://s3/new' }],
        urlsExpireAt: future(),
      }),
    );
    const putPart = vi.fn((_url: string) => Promise.resolve('"e"'));
    await uploadParts(
      file(1),
      {
        partSizeBytes: 1,
        partCount: 1,
        parts: [{ partNumber: 1, url: 'https://s3/stale' }],
        urlsExpireAt: new Date(Date.now() + 5_000).toISOString(),
      },
      { putPart, partUrls },
      { signal: new AbortController().signal },
    );
    expect(putPart.mock.calls[0]?.[0]).toBe('https://s3/new');
  });

  it('gives up after the retries and when cancelled', async () => {
    const failing = vi.fn(() => Promise.reject(new PartUploadError(500, 'boom')));
    await expect(
      uploadParts(
        file(1),
        {
          partSizeBytes: 1,
          partCount: 1,
          parts: [{ partNumber: 1, url: 'u' }],
          urlsExpireAt: future(),
        },
        { putPart: failing, partUrls: vi.fn(), sleep: () => Promise.resolve() },
        { signal: new AbortController().signal, retries: 2 },
      ),
    ).rejects.toThrow('boom');
    expect(failing).toHaveBeenCalledTimes(3);

    const abort = new AbortController();
    abort.abort();
    await expect(
      uploadParts(
        file(1),
        {
          partSizeBytes: 1,
          partCount: 1,
          parts: [{ partNumber: 1, url: 'u' }],
          urlsExpireAt: future(),
        },
        { putPart: vi.fn(), partUrls: vi.fn() },
        { signal: abort.signal },
      ),
    ).rejects.toThrow();
  });

  it('refuses a part without an ETag (the bucket CORS rule must expose it)', async () => {
    await expect(
      uploadParts(
        file(1),
        {
          partSizeBytes: 1,
          partCount: 1,
          parts: [{ partNumber: 1, url: 'u' }],
          urlsExpireAt: future(),
        },
        { putPart: () => Promise.resolve(''), partUrls: vi.fn(), sleep: () => Promise.resolve() },
        { signal: new AbortController().signal, retries: 0 },
      ),
    ).rejects.toThrow(/ETag/);
  });
});
