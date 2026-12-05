import { relayResponseInfo, relayTarget } from './relay';

export type MapKitTransportMode = 'direct' | 'cf-relay' | 'cf-all';
export interface MapKitRequestResult {
  url: string;
  status: number;
  duration: number;
  relay?: ReturnType<typeof relayResponseInfo>;
  cancelled?: boolean;
}
interface Options { mode: MapKitTransportMode; onRequest?: (result: MapKitRequestResult) => void }
let installed: { mode: MapKitTransportMode; dispose: () => void } | undefined;

/** Install before loading the SDK. One installation serves every map in the page. */
export function installMapKitTransport(options: Options): () => void {
  if (installed) {
    if (installed.mode !== options.mode) throw Error('Reload before changing map transport');
    return installed.dispose;
  }
  const originalFetch = window.fetch;
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const origin = window.location.origin;
  const xhrUrls = new WeakMap<XMLHttpRequest, string>();
  const target = (url: string) => options.mode === 'direct' ? null : relayTarget(url, origin, options.mode === 'cf-all');
  function report(result: MapKitRequestResult) {
    // Reporting is optional and must never change an SDK request's outcome.
    try { options.onRequest?.(result); } catch { /* No raw URL or credentials in logs. */ }
  }
  const wrappedFetch: typeof fetch = async function (this: Window, ...args) {
    const url = args[0] instanceof Request ? args[0].url : String(args[0]);
    const relay = target(url);
    if (!relay && !options.onRequest) return originalFetch.apply(this, args);
    const since = performance.now();
    try {
      let response: Response;
      if (relay) {
        const request = new Request(...args);
        const headers = new Headers({ 'X-NextTime-MapKit-Diagnostic': 'bootstrap-v1' });
        const auth = request.headers.get('authorization');
        if (auth) headers.set('authorization', auth);
        response = await originalFetch(relay.url, { method: 'POST', headers, body: relay.body,
          credentials: 'omit', cache: 'no-store', redirect: 'error', signal: request.signal });
      } else response = await originalFetch.apply(this, args);
      report({ url, status: response.status, duration: performance.now() - since,
        relay: relay ? relayResponseInfo(name => response.headers.get(name)) : undefined });
      return response;
    } catch (error) {
      const cancelled = error instanceof Error && error.name === 'AbortError';
      report({ url, status: 0, duration: performance.now() - since, cancelled,
        relay: relay && !cancelled ? { status: 0, relayError: 'unknown', relayColo: undefined } : undefined });
      throw error;
    }
  };
  const wrappedOpen = function (this: XMLHttpRequest, ...args: Parameters<XMLHttpRequest['open']>) {
    const url = String(args[1]); xhrUrls.set(this, url);
    const relay = target(url);
    if (relay) { args[0] = 'POST'; args[1] = relay.url; }
    const result = Reflect.apply(originalOpen, this, args);
    if (relay) this.setRequestHeader('X-NextTime-MapKit-Diagnostic', 'bootstrap-v1');
    return result;
  } as XMLHttpRequest['open'];
  const wrappedSend: XMLHttpRequest['send'] = function (this: XMLHttpRequest, ...args) {
    const url = xhrUrls.get(this);
    const relay = url ? target(url) : null;
    if (url && options.onRequest) {
      const since = performance.now(); let cancelled = false;
      const onAbort = () => { cancelled = true; };
      this.addEventListener('abort', onAbort, { once: true });
      this.addEventListener('loadend', () => {
        this.removeEventListener('abort', onAbort);
        report({ url, status: this.status, duration: performance.now() - since, cancelled,
          relay: relay && !cancelled ? relayResponseInfo(name => this.getResponseHeader(name)) : undefined });
      }, { once: true });
    }
    return Reflect.apply(originalSend, this, relay?.body !== undefined ? [relay.body] : args);
  };
  window.fetch = wrappedFetch;
  XMLHttpRequest.prototype.open = wrappedOpen;
  XMLHttpRequest.prototype.send = wrappedSend;
  const installation = { mode: options.mode, dispose: () => {
    if (installed !== installation) return;
    if (window.fetch === wrappedFetch) window.fetch = originalFetch;
    if (XMLHttpRequest.prototype.open === wrappedOpen) XMLHttpRequest.prototype.open = originalOpen;
    if (XMLHttpRequest.prototype.send === wrappedSend) XMLHttpRequest.prototype.send = originalSend;
    installed = undefined;
  } };
  installed = installation;
  return installation.dispose;
}
