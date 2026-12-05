// Verified against Apple's /ck-auth/scripts/ckauth.js. The IDMS page can report
// cancellation, but only the CloudKit callback origin may supply a session.
const CALLBACK_ORIGIN = 'https://cdn.apple-cloudkit.com';
const LOGIN_ORIGIN = 'https://idmsa.apple.com';

export function validateAppleRedirect(value: string): string {
  try {
    const url = new URL(value);
    if (url.origin === LOGIN_ORIGIN && url.pathname === '/IDMSWebAuth/auth' && !url.username && !url.password) return url.href;
  } catch { /* Invalid URLs are rejected without disclosing their query. */ }
  throw Error('AUTH_REDIRECT_REJECTED');
}

export function openAppleSignIn(redirect: string, signal?: AbortSignal, host: Window = window): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (signal?.aborted) { reject(Error('AUTH_CANCELLED')); return; }
    const url = validateAppleRedirect(redirect);
    // Must run synchronously from a click. The opener is required by Apple's
    // documented popup transport; source AND exact origin are checked below.
    const popup = host.open(url, '_blank', 'popup,width=700,height=700');
    if (!popup) { reject(Error('AUTH_POPUP_BLOCKED')); return; }
    let settled = false;
    const finish = (token?: string, code?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout); clearInterval(closedPoll);
      host.removeEventListener('message', message);
      signal?.removeEventListener('abort', cancel);
      try { popup.close(); } catch { /* A detached popup may already be closed. */ }
      if (code) reject(Error(code)); else resolve(token!);
    };
    const cancel = () => finish(undefined, 'AUTH_CANCELLED');
    const message = (event: MessageEvent) => {
      if (event.source !== popup || (event.origin !== CALLBACK_ORIGIN && event.origin !== LOGIN_ORIGIN)) return;
      const data: unknown = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const payload = data as Record<string, unknown>;
      if (event.origin === CALLBACK_ORIGIN && Object.hasOwn(payload, 'ckSession')) {
        if (typeof payload.ckSession !== 'string' || !payload.ckSession.trim() || payload.ckSession.length > 65536) {
          finish(undefined, 'AUTH_INVALID_CALLBACK'); return;
        }
        finish(payload.ckSession);
      } else if (typeof payload.errorMessage === 'string') finish(undefined, 'AUTH_PROVIDER_ERROR');
    };
    const timeout = setTimeout(() => finish(undefined, 'AUTH_TIMEOUT'), 300000);
    let closedChecks = 0;
    const closedPoll = setInterval(() => {
      // Allow an already queued postMessage to arrive after Apple closes itself.
      if (popup.closed && ++closedChecks >= 2) finish(undefined, 'AUTH_POPUP_CLOSED');
    }, 500);
    host.addEventListener('message', message);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

export function authRequest<T>(request: Promise<T>, signal?: AbortSignal): Promise<T> {
  let cleanup = () => {};
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(Error('AUTH_CANCELLED'));
    const timeout = setTimeout(() => reject(Error('AUTH_REQUEST_TIMEOUT')), 20000);
    cleanup = () => { clearTimeout(timeout); signal?.removeEventListener('abort', cancel); };
    if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, { once: true });
    request.then(resolve, reject);
  }).finally(() => cleanup());
}
