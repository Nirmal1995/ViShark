import { describe, expect, it } from 'vitest';
import { loadConfig, redisUrl } from '../../src/config.ts';

describe('worker configuration', () => {
  it('takes a full Redis URL, or host, port and password', () => {
    expect(redisUrl(loadConfig({ REDIS_URL: 'redis://:pw@localhost:6379/0' }))).toBe(
      'redis://:pw@localhost:6379/0',
    );
    expect(redisUrl(loadConfig({ REDIS_HOST: '172.31.5.10', REDIS_PASSWORD: 'p@ss/word' }))).toBe(
      'redis://:p%40ss%2Fword@172.31.5.10:6379/0',
    );
  });

  it('refuses to start without Redis, or with half a key pair', () => {
    expect(() => loadConfig({})).toThrow(/REDIS_URL/);
    expect(() => loadConfig({ REDIS_HOST: 'h', S3_ACCESS_KEY_ID: 'only-the-id' })).toThrow(
      /S3_ACCESS_KEY_ID/,
    );
  });
});
