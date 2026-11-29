import { VIDEO_MIME_TYPES, type VideoMimeType } from '@streamhub/contracts';
import { useRef, useState } from 'react';
import { uploads } from '../api/endpoints.ts';
import { uploadParts, xhrPutPart } from '../lib/multipart.ts';
import { ErrorNotice, formatBytes } from './ui.tsx';

type Phase =
  | { kind: 'idle' }
  | { kind: 'uploading'; sent: number; total: number }
  | { kind: 'finishing' }
  | { kind: 'done' };

/** Pick a video file and upload it to one lesson. */
export function LessonUpload({ videoId, onFinished }: { videoId: string; onFinished: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [error, setError] = useState<unknown>(null);
  const controller = useRef<AbortController | null>(null);

  async function start() {
    if (!file) return;
    if (!(VIDEO_MIME_TYPES as readonly string[]).includes(file.type)) {
      setError(new Error('Choose an MP4, MOV or WebM video.'));
      return;
    }
    setError(null);
    const abort = new AbortController();
    controller.current = abort;
    let started = false;
    try {
      const session = await uploads.start(videoId, {
        sizeBytes: file.size,
        mimeType: file.type as VideoMimeType,
      });
      started = true;
      setPhase({ kind: 'uploading', sent: 0, total: file.size });
      const parts = await uploadParts(
        file,
        session,
        { putPart: xhrPutPart, partUrls: (numbers) => uploads.partUrls(videoId, numbers) },
        {
          signal: abort.signal,
          onProgress: (sent, total) => setPhase({ kind: 'uploading', sent, total }),
        },
      );
      setPhase({ kind: 'finishing' });
      await uploads.complete(videoId, { parts });
      setPhase({ kind: 'done' });
      onFinished();
    } catch (err) {
      setPhase({ kind: 'idle' });
      if (started) {
        // Leave nothing half-uploaded behind (S3 would keep billing the parts).
        await uploads.abort(videoId).catch(() => undefined);
      }
      if (!(err instanceof DOMException && err.name === 'AbortError')) setError(err);
    } finally {
      controller.current = null;
    }
  }

  const busy = phase.kind === 'uploading' || phase.kind === 'finishing';
  const percent =
    phase.kind === 'uploading' && phase.total > 0
      ? Math.floor((phase.sent / phase.total) * 100)
      : 0;

  return (
    <div className="upload">
      <ErrorNotice error={error} />
      {phase.kind === 'done' ? (
        <p className="notice" role="status">
          Uploaded. The video is being prepared for streaming; this takes a few minutes.
        </p>
      ) : (
        <>
          <label className="file-pick">
            <span>Video file</span>
            <input
              type="file"
              accept={VIDEO_MIME_TYPES.join(',')}
              disabled={busy}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setError(null);
              }}
            />
          </label>
          {file ? <span className="hint">{formatBytes(file.size)}</span> : null}
          {phase.kind === 'uploading' ? (
            <div className="progress">
              <progress max={100} value={percent} aria-label="Upload progress" />
              <span>
                {percent}% of {formatBytes(phase.total)}
              </span>
            </div>
          ) : null}
          {phase.kind === 'finishing' ? <p role="status">Checking the upload…</p> : null}
          <div className="actions">
            <button type="button" disabled={!file || busy} onClick={() => void start()}>
              Upload
            </button>
            {busy ? (
              <button
                type="button"
                className="secondary"
                onClick={() => controller.current?.abort()}
              >
                Cancel
              </button>
            ) : null}
          </div>
          <p className="hint">Keep this page open until the upload finishes.</p>
        </>
      )}
    </div>
  );
}
