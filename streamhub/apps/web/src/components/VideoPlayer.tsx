import { useEffect, useRef } from 'react';
import type { PlaybackDto } from '../api/types.ts';

/**
 * Plays a lesson: HLS through hls.js (or natively where MSE is missing), or the source
 * file through a signed URL. Reports the position so the API can resume it.
 *
 * Playback URLs expire. When the player hits an expired URL it calls
 * onExpired, the page fetches a fresh playback answer, and the player picks up
 * at the same position.
 */
export function VideoPlayer({
  playback,
  onPosition,
  onExpired,
  startAt,
}: {
  playback: PlaybackDto;
  onPosition: (seconds: number, final: boolean) => void;
  onExpired: (atSeconds: number) => void;
  startAt: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  // Callbacks change on every render; the effect must not restart for that.
  const callbacks = useRef({ onPosition, onExpired });
  callbacks.current = { onPosition, onExpired };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let disposed = false;
    let destroyHls: (() => void) | null = null;

    const seekToStart = () => {
      if (startAt > 0 && Number.isFinite(video.duration) && startAt < video.duration - 5) {
        video.currentTime = startAt;
      }
    };
    video.addEventListener('loadedmetadata', seekToStart, { once: true });

    if (playback.kind === 'hls') {
      // hls.js wherever Media Source Extensions exist (it handles expiring
      // URLs and errors the same way in every browser); the browser's own HLS
      // only where MSE is missing (older iPhones).
      void import('hls.js').then(({ default: Hls }) => {
        if (disposed) return;
        if (!Hls.isSupported()) {
          video.src = playback.url;
          return;
        }
        const hls = new Hls({ startPosition: startAt > 0 ? startAt : -1 });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          const status = (data.response as { code?: number } | undefined)?.code;
          if (status === 403 || status === 401) {
            callbacks.current.onExpired(video.currentTime);
          } else if (data.fatal) {
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
            else callbacks.current.onExpired(video.currentTime);
          }
        });
        hls.loadSource(playback.url);
        hls.attachMedia(video);
        destroyHls = () => hls.destroy();
      });
    } else {
      video.src = playback.url;
    }

    const onError = () => {
      // A signed source URL that expired answers 403; the element only says "error".
      if (Date.now() > Date.parse(playback.expiresAt) - 30_000) {
        callbacks.current.onExpired(video.currentTime);
      }
    };
    video.addEventListener('error', onError);

    // Position: every 15 s while playing, and on pause, end and leaving.
    let lastSent = -1;
    const report = (final: boolean) => {
      const t = Math.floor(video.currentTime);
      if (Number.isFinite(t) && (final || Math.abs(t - lastSent) >= 15)) {
        lastSent = t;
        callbacks.current.onPosition(t, final);
      }
    };
    const onTime = () => report(false);
    const onPause = () => report(true);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('pause', onPause);
    video.addEventListener('ended', onPause);

    return () => {
      disposed = true;
      if (!video.paused) report(true);
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('ended', onPause);
      video.removeEventListener('error', onError);
      video.removeEventListener('loadedmetadata', seekToStart);
      destroyHls?.();
      video.removeAttribute('src');
      video.load();
    };
  }, [playback, startAt]);

  return (
    <div className="player">
      <video
        ref={videoRef}
        controls
        playsInline
        preload="metadata"
        poster={playback.posterUrl ?? undefined}
        controlsList="nodownload"
      />
    </div>
  );
}
