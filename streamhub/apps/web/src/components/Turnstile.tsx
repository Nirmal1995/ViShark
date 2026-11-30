import { useEffect, useRef } from 'react';

/**
 * Cloudflare Turnstile ("verify you are human") for the public forms. Only
 * rendered when the server has a site key; the page CSP then allows
 * challenges.cloudflare.com for this script and its frame (web-app.ts).
 * The answer is a one-time token the server checks with Cloudflare.
 */
type TurnstileApi = {
  render: (
    el: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile missing'));
    script.onerror = () => {
      loading = null;
      reject(new Error('Could not load the human check'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function Turnstile({
  siteKey,
  onToken,
  resetKey = 0,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
  /** Change it to get a fresh challenge (a token works once). */
  resetKey?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  callback.current = onToken;

  useEffect(() => {
    let widgetId: string | null = null;
    let api: TurnstileApi | null = null;
    let cancelled = false;
    loadTurnstile().then(
      (loaded) => {
        if (cancelled || !box.current) return;
        api = loaded;
        widgetId = loaded.render(box.current, {
          sitekey: siteKey,
          callback: (token) => callback.current(token),
          'expired-callback': () => callback.current(null),
          'error-callback': () => callback.current(null),
        });
      },
      () => callback.current(null),
    );
    return () => {
      cancelled = true;
      if (api && widgetId) api.remove(widgetId);
      callback.current(null);
    };
  }, [siteKey, resetKey]);

  return <div className="turnstile" ref={box} />;
}
