export function bootstrapRelayURL(raw: string, origin: string): string | null {
  try {
    const url = new URL(raw);
    if (url.origin !== 'https://cdn.apple-mapkit.com' || url.pathname !== '/ma/bootstrap' || url.username || url.password || url.hash) return null;
    return `${origin}/api/mapkit/bootstrap${url.search}`;
  } catch { return null; }
}
export function relayTarget(raw: string, origin: string, includeData: boolean): { url: string; body?: string } | null {
  const bootstrap = bootstrapRelayURL(raw, origin);
  if (bootstrap) return { url: bootstrap };
  if (!includeData) return null;
  try {
    const url = new URL(raw);
    if (url.origin !== 'https://cdn.apple-mapkit.com' || url.username || url.password || url.hash) return null;
    const paths: Record<string, string> = { '/md/v1/manifest': '/api/mapkit/manifest', '/ti/tile': '/api/mapkit/tile',
      '/md/v1/vtile': '/api/mapkit/vtile', '/md/v1/ttile': '/api/mapkit/ttile',
      '/md/v1/icon': '/api/mapkit/icon', '/md/v1/shield': '/api/mapkit/shield' };
    return paths[url.pathname] ? { url: origin + paths[url.pathname], body: url.search.slice(1) } : null;
  } catch { return null; }
}
const errorCodes = ['method_not_allowed', 'origin_rejected', 'invalid_map_token', 'invalid_parameters', 'invalid_body',
  'relay_unavailable', 'rate_limited', 'upstream_unreachable', 'upstream_redirect', 'upstream_invalid'];
export function relayResponseInfo(header: (name: string) => string | null) {
  const value = header('X-NextTime-Upstream-Status') ?? '';
  const status = /^[1-5]\d{2}$/.test(value) ? Number(value) : 0;
  const code = header('X-NextTime-Relay-Error');
  const colo = header('X-NextTime-Relay-Colo');
  return { status, relayError: code && errorCodes.includes(code) ? code : status ? undefined : 'unknown',
    relayColo: colo && /^[A-Z]{3}$/.test(colo) ? colo : undefined };
}
