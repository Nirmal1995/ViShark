import { describe, expect, it } from 'vitest';
import { createMetrics } from '../../src/infrastructure/metrics.ts';

describe('queue depth metric', () => {
  it('reports each tracked queue by state at scrape time', async () => {
    const metrics = createMetrics();
    let waiting = 2;
    metrics.trackQueue('video-transcode', () => Promise.resolve({ waiting, active: 1 }));
    let text = await metrics.registry.metrics();
    expect(text).toContain(
      'bullmq_queue_jobs{queue="video-transcode",state="waiting",service="streamhub-api"} 2',
    );
    waiting = 0;
    text = await metrics.registry.metrics();
    expect(text).toContain(
      'bullmq_queue_jobs{queue="video-transcode",state="waiting",service="streamhub-api"} 0',
    );
  });

  it('leaves the series out while Redis is down instead of failing the scrape', async () => {
    const metrics = createMetrics();
    metrics.trackQueue('video-transcode', () => Promise.reject(new Error('redis down')));
    const text = await metrics.registry.metrics();
    expect(text).toContain('# TYPE bullmq_queue_jobs gauge');
    expect(text).not.toContain('bullmq_queue_jobs{');
    expect(text).toContain('process_cpu_user_seconds_total');
  });
});
