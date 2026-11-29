import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration, tokenFromHash } from '../src/components/ui.tsx';

describe('helpers', () => {
  it('reads the token from the link fragment only', () => {
    expect(tokenFromHash('#token=abc_DEF-123')).toBe('abc_DEF-123');
    expect(tokenFromHash('#other=1&token=xyz')).toBe('xyz');
    expect(tokenFromHash('')).toBeNull();
    expect(tokenFromHash('#token=<script>')).toBeNull();
  });

  it('formats durations and sizes', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(null)).toBe('');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});
