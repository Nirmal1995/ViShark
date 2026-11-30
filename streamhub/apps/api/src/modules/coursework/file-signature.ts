import type { CourseworkContentType } from '@streamhub/contracts';

/**
 * First-bytes check for coursework files (ADR-054): a file must start with
 * the signature of the type it was declared as, so an executable or an HTML
 * page cannot be uploaded labelled as a PDF. Office documents are ZIP
 * containers, so they share the ZIP signature. Plain text has no signature;
 * it is accepted when the first bytes contain no NUL byte (not binary).
 */
export const COURSEWORK_SIGNATURE_BYTES = 512;

const startsWith = (bytes: Uint8Array, signature: number[]) =>
  bytes.length >= signature.length && signature.every((value, i) => bytes[i] === value);

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

export function courseworkMatchesType(
  bytes: Uint8Array,
  contentType: CourseworkContentType,
): boolean {
  switch (contentType) {
    case 'application/pdf':
      return startsWith(bytes, PDF);
    case 'application/zip':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      return startsWith(bytes, ZIP);
    case 'image/png':
      return startsWith(bytes, PNG);
    case 'image/jpeg':
      return startsWith(bytes, JPEG);
    case 'text/plain':
      return bytes.length > 0 && !bytes.includes(0);
  }
}
