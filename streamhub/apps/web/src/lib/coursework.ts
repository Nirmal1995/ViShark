import {
  COURSEWORK_FILE_TYPES,
  COURSEWORK_MAX_FILE_BYTES,
  type CourseworkContentType,
  type CourseworkFileDto,
} from '@streamhub/contracts';
import { coursework } from '../api/endpoints.ts';

/**
 * Coursework files (ADR-054): checked here for a friendly message, then
 * PUT straight to storage with the pre-signed URL. The server checks the
 * size and first bytes again when the file is attached.
 */
const BY_EXTENSION: Record<string, CourseworkContentType> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  zip: 'application/zip',
};

export const ACCEPT = Object.keys(BY_EXTENSION)
  .map((ext) => `.${ext}`)
  .join(',');

export const ALLOWED_DESCRIPTION = [...new Set(Object.values(COURSEWORK_FILE_TYPES))].join(', ');

/** The declared type, from the browser or the extension; null if not allowed. */
export function contentTypeOf(file: Pick<File, 'name' | 'type'>): CourseworkContentType | null {
  if (file.type in COURSEWORK_FILE_TYPES) return file.type as CourseworkContentType;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return BY_EXTENSION[ext] ?? null;
}

export function checkFile(file: Pick<File, 'name' | 'type' | 'size'>): string | null {
  if (!contentTypeOf(file)) return `${file.name}: only ${ALLOWED_DESCRIPTION} files`;
  if (file.size === 0) return `${file.name} is empty`;
  if (file.size > COURSEWORK_MAX_FILE_BYTES) {
    return `${file.name} is larger than ${COURSEWORK_MAX_FILE_BYTES / 1024 / 1024} MB`;
  }
  return null;
}

function put(
  url: string,
  headers: Record<string, string>,
  file: File,
  onProgress: (n: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => onProgress(event.loaded / Math.max(event.total, 1));
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (HTTP ${xhr.status})`));
    xhr.onerror = () => reject(new Error('Network error while uploading'));
    xhr.send(file);
  });
}

export async function uploadCourseworkFile(
  assignmentId: string,
  file: File,
  onProgress: (fraction: number) => void = () => undefined,
): Promise<CourseworkFileDto> {
  const problem = checkFile(file);
  if (problem) throw new Error(problem);
  const started = await coursework.startUpload(assignmentId, {
    fileName: file.name,
    contentType: contentTypeOf(file)!,
    sizeBytes: file.size,
  });
  await put(started.uploadUrl, started.headers, file, onProgress);
  return started.file;
}

/** Fetches a short-lived link and lets the browser download the file. */
export async function downloadCourseworkFile(fileId: string): Promise<void> {
  const { url } = await coursework.download(fileId);
  window.location.assign(url);
}

export function formatDue(iso: string): string {
  return new Date(iso).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' });
}

/** datetime-local value (local time, no seconds) for an ISO date, and back. */
export function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}
