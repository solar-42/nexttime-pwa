import { load, type MapKit, type MapKitConfigurationChangeEvent, type MapKitConfigurationErrorEvent } from '@apple/mapkit-loader';
import { installMapKitTransport } from '../maps/transport';

let pending: Promise<MapKit> | undefined;

function discardFailedScript() {
  // The official loader keeps its script element after a failed download.
  if (!(window as Window & { mapkit?: MapKit }).mapkit) {
    document.querySelector('script[src="https://cdn.apple-mapkit.com/mk/6/mapkit.core.js"]')?.remove();
  }
}

function initialize(token: string): Promise<MapKit> {
  return new Promise((resolve, reject) => {
    let kit: MapKit | undefined;
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!kit) discardFailedScript();
      finish(new Error('Apple Maps timed out'));
    }, 12000);
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      kit?.removeEventListener('configuration-change', change);
      kit?.removeEventListener('error', fail);
      if (error) reject(error);
      else resolve(kit!);
    }
    function change(event: Event) {
      if ((event as MapKitConfigurationChangeEvent).status === 'Initialized') finish();
    }
    function fail(event: Event) {
      finish(new Error(`Apple Maps configuration: ${(event as MapKitConfigurationErrorEvent).status}`));
    }
    load({ version: '6', libraries: ['full-map'], language: 'zh-CN' }).then(api => {
      // A download completing after timeout must not restart an abandoned attempt.
      if (settled) return;
      kit = api;
      kit.addEventListener('configuration-change', change);
      kit.addEventListener('error', fail);
      kit.init({ authorizationCallback: done => done(token), language: 'zh-CN' });
    }).catch(() => {
      if (settled) return;
      discardFailedScript();
      finish(new Error('Apple Maps unavailable'));
    });
  });
}

export function loadAppleMaps(): Promise<MapKit> {
  const token = import.meta.env.VITE_MAPKIT_TOKEN?.trim();
  if (!token || !navigator.onLine) return Promise.reject(new Error('Apple Maps unavailable'));
  if (pending) return pending;
  installMapKitTransport({ mode: 'cf-all' });
  const attempt = initialize(token);
  pending = attempt;
  void attempt.then(kit => {
    const invalidate = () => {
      if (pending === attempt) pending = undefined;
      kit.removeEventListener('error', invalidate);
    };
    kit.addEventListener('error', invalidate);
  }, () => {
    if (pending === attempt) pending = undefined;
  });
  return attempt;
}
