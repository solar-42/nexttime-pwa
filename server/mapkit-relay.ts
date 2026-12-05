import type { Env } from './types';

const APPLE_BOOTSTRAP = 'https://cdn.apple-mapkit.com/ma/bootstrap';
const LIMIT = 262144;
const baseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-NextTime-Relay': 'bootstrap-v1' };
function failure(code: string, status: number) {
  return Response.json({ error: 'mapkit_relay_failed', code }, { status,
    headers: { ...baseHeaders, 'X-NextTime-Relay-Error': code, ...(status === 429 ? { 'Retry-After': '60' } : {}) } });
}
function mapToken(value: string | null) {
  if (!value || value.length > 8192 || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(value)) return false;
  try {
    const [header, payload] = value.slice(7).split('.').map(part => part.replace(/-/g, '+').replace(/_/g, '/'));
    const h = JSON.parse(atob(header)); const p = JSON.parse(atob(payload));
    // Format/scope check only. Apple performs cryptographic authentication.
    return h.alg === 'ES256' && typeof h.kid === 'string' && typeof p.iss === 'string' && p.scope === 'mapkit_js';
  } catch { return false; }
}
async function limitedBytes(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength; if (size > limit) throw Error('size'); chunks.push(value);
    }
    const out = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    return out;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
async function limitedBody(body: ReadableStream<Uint8Array> | null, limit: number) {
  return new TextDecoder('utf-8', { fatal: true }).decode(await limitedBytes(body, limit));
}
export async function handleMapKitRelay(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return failure('method_not_allowed', 405);
  const origin = env.APP_ORIGIN;
  if (!origin || new URL(request.url).origin !== origin || request.headers.get('origin') !== origin ||
    request.headers.get('X-NextTime-MapKit-Diagnostic') !== 'bootstrap-v1') return failure('origin_rejected', 403);
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return failure('origin_rejected', 403);
  const auth = request.headers.get('authorization');
  if (!mapToken(auth)) return failure('invalid_map_token', 400);
  const query = new URL(request.url).searchParams;
  const rules: Record<string, RegExp> = { apiVersion: /^2$/, mkjsVersion: /^6\.\d{1,4}\.\d{1,5}$/, poi: /^[01]$/, countryCode: /^[A-Z]{2}$/ };
  for (const [key, value] of query) {
    if (!rules[key]?.test(value) || query.getAll(key).length !== 1) return failure('invalid_parameters', 400);
  }
  if (!query.has('apiVersion') || !query.has('mkjsVersion') || !query.has('poi')) return failure('invalid_parameters', 400);
  try { if (await limitedBody(request.body, 1)) return failure('invalid_body', 400); } catch { return failure('invalid_body', 400); }
  const address = request.headers.get('CF-Connecting-IP');
  const key = address && /^[a-f0-9:.]{1,45}$/i.test(address) ? address : 'unknown';
  try {
    if (!env.AUTH_RATE_LIMITER) return failure('relay_unavailable', 503);
    if (!(await env.AUTH_RATE_LIMITER.limit({ key: `mapkit-bootstrap:${key}` })).success) return failure('rate_limited', 429);
  } catch { return failure('relay_unavailable', 503); }
  const headers = new Headers({ Authorization: auth!, Accept: 'application/json', Origin: origin, Referer: origin + '/' });
  const agent = request.headers.get('user-agent'); if (agent && agent.length <= 512) headers.set('User-Agent', agent);
  const target = new URL(APPLE_BOOTSTRAP); target.search = query.toString();
  let upstream: Response;
  try {
    upstream = await fetch(target.href, { method: 'GET', headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000) });
  } catch { return failure('upstream_unreachable', 502); }
  if (upstream.status >= 300 && upstream.status < 400) { await upstream.body?.cancel(); return failure('upstream_redirect', 502); }
  let body: string;
  try {
    body = await limitedBody(upstream.body, LIMIT);
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid');
  } catch { return failure('upstream_invalid', 502); }
  const resultHeaders = new Headers({ ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'X-NextTime-Upstream-Status': String(upstream.status) });
  const colo = (request as Request & { cf?: { colo?: string } }).cf?.colo;
  if (colo && /^[A-Z]{3}$/.test(colo)) resultHeaders.set('X-NextTime-Relay-Colo', colo);
  return new Response(body, { status: upstream.status, headers: resultHeaders });
}

export async function handleMapKitDataRelay(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return failure('method_not_allowed', 405);
  const origin = env.APP_ORIGIN;
  const url = new URL(request.url);
  const paths: Record<string, string> = { '/api/mapkit/manifest': '/md/v1/manifest', '/api/mapkit/tile': '/ti/tile',
    '/api/mapkit/vtile': '/md/v1/vtile', '/api/mapkit/ttile': '/md/v1/ttile',
    '/api/mapkit/icon': '/md/v1/icon', '/api/mapkit/shield': '/md/v1/shield' };
  const path = paths[url.pathname];
  if (!path || url.search) return failure('invalid_parameters', 400);
  if (!origin || url.origin !== origin || request.headers.get('origin') !== origin ||
    request.headers.get('X-NextTime-MapKit-Diagnostic') !== 'bootstrap-v1') return failure('origin_rejected', 403);
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return failure('origin_rejected', 403);
  let query: URLSearchParams;
  try { query = new URLSearchParams(await limitedBody(request.body, 16384)); } catch { return failure('invalid_body', 400); }
  const allowed = path === '/md/v1/manifest' ? ['accessKey']
    : path === '/md/v1/icon' ? ['scale', 'subtype', 'tint', 'emphasis', 'style', 'zoom', 'attributes', 'name', 'v', 'accessKey']
    : path === '/md/v1/shield' ? ['text', 'id', 'scale', 'variant', 'sizeGroup', 'v', 'accessKey']
    : path === '/md/v1/ttile' ? ['x', 'y', 'z', 'scale', 'v', 'accessKey']
    : path === '/md/v1/vtile' ? ['x', 'y', 'z', 'scale', 'style', 'v', 'type', 'tap', 'lang', 'country', 'region', 'tint', 'emphasis', 'accessKey']
    : ['style', 'size', 'x', 'y', 'z', 'scale', 'lang', 'v', 'poi', 'accessKey', 'emphasis', 'tint'];
  for (const [key, value] of query) {
    // Road shields can contain localized text. Keep controls, format characters
    // and all non-ASCII values in protocol fields rejected.
    const characters = path === '/md/v1/shield' && key === 'text'
      ? /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]*$/u : /^[\x20-\x7e]*$/;
    if (!allowed.includes(key) || query.getAll(key).length !== 1 || !characters.test(value) || value.length > (key === 'accessKey' ? 8192 : 128)) return failure('invalid_parameters', 400);
  }
  if (!query.get('accessKey')) return failure('invalid_parameters', 400);
  const address = request.headers.get('CF-Connecting-IP');
  const key = address && /^[a-f0-9:.]{1,45}$/i.test(address) ? address : 'unknown';
  try {
    if (!env.MAPKIT_RATE_LIMITER) return failure('relay_unavailable', 503);
    if (!(await env.MAPKIT_RATE_LIMITER.limit({ key: `mapkit-data:${key}` })).success) return failure('rate_limited', 429);
  } catch { return failure('relay_unavailable', 503); }
  const headers = new Headers({ Accept: '*/*', Origin: origin, Referer: origin + '/' });
  const agent = request.headers.get('user-agent'); if (agent && agent.length <= 512) headers.set('User-Agent', agent);
  const target = new URL(path, 'https://cdn.apple-mapkit.com'); target.search = query.toString();
  let upstream: Response;
  try { upstream = await fetch(target.href, { method: 'GET', headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000) }); }
  catch { return failure('upstream_unreachable', 502); }
  if (upstream.status >= 300 && upstream.status < 400) { await upstream.body?.cancel(); return failure('upstream_redirect', 502); }
  const resultHeaders = new Headers({ ...baseHeaders, 'X-NextTime-Upstream-Status': String(upstream.status) });
  const colo = (request as Request & { cf?: { colo?: string } }).cf?.colo;
  if (colo && /^[A-Z]{3}$/.test(colo)) resultHeaders.set('X-NextTime-Relay-Colo', colo);
  if (!upstream.ok) {
    await upstream.body?.cancel(); resultHeaders.set('Content-Type', 'application/json');
    return new Response(JSON.stringify({ error: 'apple_resource_rejected' }), { status: upstream.status, headers: resultHeaders });
  }
  if (upstream.status === 204) {
    await upstream.body?.cancel();
    return new Response(null, { status: 204, headers: resultHeaders });
  }
  const type = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!type || !['application/octet-stream', 'application/x-protobuf', 'application/vnd.google.protobuf', 'application/json', 'image/png', 'image/jpeg', 'image/webp', 'image/avif'].includes(type)) {
    await upstream.body?.cancel(); return failure('upstream_invalid', 502);
  }
  try {
    const body = await limitedBytes(upstream.body, 2 * 1024 * 1024);
    resultHeaders.set('Content-Type', type);
    return new Response(body as BodyInit, { status: upstream.status, headers: resultHeaders });
  } catch { return failure('upstream_invalid', 502); }
}
