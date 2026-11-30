import { describe, expect, it } from 'vitest';
import { contentDisposition } from '../../src/infrastructure/storage.ts';
import { courseworkMatchesType } from '../../src/modules/coursework/file-signature.ts';

const bytes = (...values: number[]) => Uint8Array.from(values);
const text = (value: string) => new TextEncoder().encode(value);

describe('coursework file signatures', () => {
  it('accepts files that start like their declared type', () => {
    expect(courseworkMatchesType(text('%PDF-1.7 ...'), 'application/pdf')).toBe(true);
    const zip = bytes(0x50, 0x4b, 0x03, 0x04, 0x14);
    expect(courseworkMatchesType(zip, 'application/zip')).toBe(true);
    expect(
      courseworkMatchesType(
        zip,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).toBe(true);
    expect(
      courseworkMatchesType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image/png'),
    ).toBe(true);
    expect(courseworkMatchesType(bytes(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg')).toBe(true);
    expect(courseworkMatchesType(text('Plain notes\n'), 'text/plain')).toBe(true);
  });

  it('rejects disguised files', () => {
    expect(courseworkMatchesType(text('<html>'), 'application/pdf')).toBe(false);
    expect(courseworkMatchesType(text('MZ\x90\x00'), 'image/png')).toBe(false);
    expect(courseworkMatchesType(bytes(0x4d, 0x5a, 0x00, 0x01), 'text/plain')).toBe(false);
    expect(courseworkMatchesType(bytes(), 'text/plain')).toBe(false);
  });
});

describe('download file names', () => {
  it('always forces a download and cannot be broken out of', () => {
    expect(contentDisposition('report.pdf')).toBe(
      `attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`,
    );
    const tricky = contentDisposition('a"; filename=evil.html\'(x).pdf');
    expect(tricky.startsWith('attachment; filename="a_; filename=evil.html')).toBe(true);
    expect(tricky).toContain(`filename*=UTF-8''a%22%3B%20filename%3Devil.html%27%28x%29.pdf`);
    expect(contentDisposition('Aiste Ó Briain.pdf')).toContain('filename="Aiste _ Briain.pdf"');
  });
});
