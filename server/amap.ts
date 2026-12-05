import type { Env } from './types';

const routes = new Map([
  ['/v3/log/init', 'restapi.amap.com'],
  ['/v3/place/text', 'restapi.amap.com'],
  ['/v3/geocode/regeo', 'restapi.amap.com'],
  ['/v3/assistant/coordinate/convert', 'restapi.amap.com'],
  ['/v4/map/styles', 'webapi.amap.com'],
  ['/v4/map/styles2', 'webapi.amap.com'],
]);
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const failure = (error: string, status: number) => Response.json({ error }, { status, headers });

// AMap's documented serviceHost must end in the root-level /_AMapService prefix.
// Only the services used by the PWA are exposed; this is not an arbitrary proxy.
export async function handleAmap(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'GET') return failure('method_not_allowed', 405);
  if (!env.APP_ORIGIN || !env.AMAP_JS_KEY || !env.AMAP_SECURITY_CODE) return failure('amap_configuration_required', 503);
  let caller = request.headers.get('origin');
  try { caller ||= new URL(request.headers.get('referer') || '').origin; } catch { /* no valid referrer */ }
  if (caller !== env.APP_ORIGIN) return failure('origin_rejected', 403);
  if (env.AMAP_RATE_LIMITER && !(await env.AMAP_RATE_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })).success) return failure('rate_limited', 429);
  const input = new URL(request.url);
  if (input.pathname === '/api/amap/config') return Response.json({ key: env.AMAP_JS_KEY, serviceHost: env.APP_ORIGIN + '/_AMapService' }, { headers });
  const path = input.pathname.slice('/_AMapService'.length);
  const host = routes.get(path);
  if (!host) return failure('route_not_allowed', 404);
  if (input.search.length > 6000) return failure('query_too_long', 400);
  const callback = input.searchParams.get('callback');
  if (callback && !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(callback)) return failure('invalid_callback', 400);
  const upstream = new URL(path, `https://${host}`);
  upstream.search = input.search;
  upstream.searchParams.set('key', env.AMAP_JS_KEY);
  upstream.searchParams.set('jscode', env.AMAP_SECURITY_CODE);
  try {
    const result = await fetcher(upstream, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { Referer: env.APP_ORIGIN + '/' } });
    if (!result.ok) return failure('amap_upstream_' + result.status, 502);
    // Responses here are JSON/JSONP/styles. Never return echoed security material or upstream headers.
    const body = (await result.text()).replaceAll(env.AMAP_SECURITY_CODE, '[redacted]');
    return new Response(body, { headers: { ...headers, 'Content-Type': callback ? 'application/javascript; charset=utf-8' : (result.headers.get('Content-Type')?.includes('javascript') ? 'application/javascript; charset=utf-8' : 'application/json; charset=utf-8') } });
  } catch { return failure('amap_upstream_unavailable', 502); }
}
