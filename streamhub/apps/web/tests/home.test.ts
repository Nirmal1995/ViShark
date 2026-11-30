import { describe, expect, it } from 'vitest';
import { COVER_COLOURS, coverColour } from '../src/lib/covers.ts';
import { sameDay, startOfWeek } from '../src/pages/HomePage.tsx';

describe('the week', () => {
  it('starts on Monday, also from a Sunday', () => {
    expect(startOfWeek(new Date(2026, 10, 30, 15)).getDate()).toBe(30); // Monday 30 Nov
    expect(startOfWeek(new Date(2026, 11, 6, 23, 59)).getDate()).toBe(30); // Sunday 6 Dec
    expect(startOfWeek(new Date(2026, 11, 7, 0, 1)).getDate()).toBe(7);
    expect(startOfWeek(new Date(2026, 11, 2)).getHours()).toBe(0);
  });

  it('compares calendar days, not 24-hour spans', () => {
    expect(sameDay(new Date(2026, 11, 1, 0, 5), new Date(2026, 11, 1, 23, 55))).toBe(true);
    expect(sameDay(new Date(2026, 11, 1, 23, 55), new Date(2026, 11, 2, 0, 5))).toBe(false);
  });
});

describe('cover colours', () => {
  it('give each course the same colour every time', () => {
    const id = '6b0d6aa1034d27724b49ae23';
    expect(coverColour(id)).toBe(coverColour(id));
    expect(COVER_COLOURS).toContain(coverColour(id));
  });
});
