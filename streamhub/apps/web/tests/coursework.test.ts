import { describe, expect, it } from 'vitest';
import { checkFile, contentTypeOf, fromLocalInput, toLocalInput } from '../src/lib/coursework.ts';

describe('coursework files in the browser', () => {
  it('takes the type from the browser, or from the extension when the browser has none', () => {
    expect(contentTypeOf({ name: 'a.pdf', type: 'application/pdf' })).toBe('application/pdf');
    expect(contentTypeOf({ name: 'essay.DOCX', type: '' })).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(contentTypeOf({ name: 'page.html', type: 'text/html' })).toBeNull();
    expect(contentTypeOf({ name: 'run.exe', type: '' })).toBeNull();
  });

  it('explains what is wrong before anything is uploaded', () => {
    expect(checkFile({ name: 'a.pdf', type: 'application/pdf', size: 10 })).toBeNull();
    expect(checkFile({ name: 'a.exe', type: '', size: 10 })).toContain('only');
    expect(checkFile({ name: 'a.pdf', type: 'application/pdf', size: 0 })).toContain('empty');
    expect(checkFile({ name: 'a.pdf', type: 'application/pdf', size: 26 * 1024 * 1024 })).toContain(
      '25 MB',
    );
  });

  it('round-trips due dates through the datetime-local field', () => {
    const iso = new Date(2026, 11, 3, 17, 30).toISOString();
    expect(toLocalInput(iso)).toBe('2026-12-03T17:30');
    expect(fromLocalInput('2026-12-03T17:30')).toBe(iso);
  });
});
