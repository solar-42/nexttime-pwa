import type { Env } from './types';
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(status === 429 ? { 'Retry-After': '2' } : {}) } });
export async function handleOsmSearch(request: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
  if (!env.APP_ORIGIN || request.headers.get('origin') !== env.APP_ORIGIN) return reply({ error: 'origin_rejected' }, 403);
  if (!env.DB) return reply({ error: 'configuration_required' }, 503);
  if (env.CATALOG_RATE_LIMITER && !(await env.CATALOG_RATE_LIMITER.limit({ key: `osm:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}` })).success) return reply({ error: 'rate_limited' }, 429);
  let query: string;
  try {
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw Error();
    // Bound the streamed body, including requests without Content-Length.
    const reader = request.body?.getReader(); if (!reader) throw Error();
    const parts: Uint8Array[] = []; let size = 0;
    try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 2048) throw Error(); parts.push(value); } } finally { await reader.cancel(); }
    const bytes = new Uint8Array(size); let at = 0; for (const part of parts) { bytes.set(part, at); at += part.length; }
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof body?.query !== 'string') throw Error();
    query = body.query.trim().replace(/\s+/g, ' ');
    if (query.length < 2 || query.length > 160 || /[\x00-\x1f]/.test(query)) throw Error();
  } catch { return reply({ error: 'invalid_query' }, 400); }
  const key = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(query.toLowerCase())))].map(x => x.toString(16).padStart(2, '0')).join('');
  const db = env.DB;
  const cached = await db.prepare('SELECT response FROM osm_search_cache WHERE cache_key = ? AND expires_at > ?').bind(key, Date.now()).first<{ response: string }>();
  if (cached) return reply({ results: JSON.parse(cached.response), cached: true });
  // A single D1 row serializes uncached requests across all Worker locations.
  const token = crypto.randomUUID(); const now = Date.now();
  const acquired = await db.prepare('UPDATE osm_search_gate SET token = ?, next_at = ? WHERE id = 1 AND next_at <= ? RETURNING token').bind(token, now + 60_000, now).first();
  if (!acquired) return reply({ error: 'search_busy' }, 429);
  let failed = false;
  let upstreamStatus: number | null = null;
  let phase = 'upstream';
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.search = new URLSearchParams({ q: query, format: 'jsonv2', limit: '5', 'accept-language': 'zh-CN,en' }).toString();
    const response = await fetcher(url, { headers: { 'User-Agent': `NextTime-Map-Test/0.8 (${env.APP_ORIGIN})`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000), redirect: 'manual' });
    upstreamStatus = response.status;
    if (!response.ok) throw Error('upstream');
    const data: unknown = await response.json(); if (!Array.isArray(data)) throw Error('upstream');
    const results = data.slice(0, 5).flatMap(item => {
      if (typeof item?.lat !== 'string' || !item.lat.trim() || typeof item?.lon !== 'string' || !item.lon.trim()) return [];
      const lat = Number(item.lat), lon = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || typeof item?.display_name !== 'string') return [];
      return [{ lat, lon, name: item.display_name.slice(0, 600) }];
    });
    phase = 'cache';
    await db.prepare('DELETE FROM osm_search_cache WHERE expires_at <= ?').bind(Date.now()).run();
    await db.prepare('INSERT INTO osm_search_cache(cache_key, response, expires_at) VALUES(?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET response = excluded.response, expires_at = excluded.expires_at').bind(key, JSON.stringify(results), Date.now() + 7 * 86400_000).run();
    return reply({ results, cached: false });
  } catch (error) { failed = true; return reply({ error: 'search_unavailable', phase, upstreamStatus, timeout: error instanceof Error && error.name === 'TimeoutError' }, 502); }
  finally {
    // Cool down after completion (longer after errors); never retry upstream automatically.
    await db.prepare('UPDATE osm_search_gate SET next_at = ? WHERE id = 1 AND token = ?').bind(Date.now() + (failed ? 10_000 : 1100), token).run();
  }
}
