import { afterEach, expect, test, vi } from 'vitest';
// Historical relay unit coverage; these handlers are no longer exposed by the PWA router.
import {handleMapKitRelay, handleMapKitDataRelay} from '../server/mapkit-relay';
import type {Env} from '../server/types';
const worker = { fetch(request: Request, env: Env) { return new URL(request.url).pathname === '/api/mapkit/bootstrap' ? handleMapKitRelay(request, env) : handleMapKitDataRelay(request, env); } };
import { bootstrapRelayURL, relayTarget } from '../src/maps/relay';

const origin = 'https://fddm.solar42.cc';
const params = 'apiVersion=2&mkjsVersion=6.1.205&poi=1';
const jwt = [{ alg: 'ES256', kid: 'test-key' }, { iss: 'test-team', scope: 'mapkit_js' }]
  .map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.') + '.signature';
const env = { APP_ORIGIN: origin, AUTH_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) } };
function request(overrides: RequestInit = {}, query = params) {
  return new Request(`${origin}/api/mapkit/bootstrap?${query}`, { method: 'POST', headers: {
    Origin: origin, Authorization: `Bearer ${jwt}`, 'X-NextTime-MapKit-Diagnostic': 'bootstrap-v1',
    'CF-Connecting-IP': '192.0.2.1', Cookie: 'private-session', 'X-Forwarded-For': '192.0.2.1',
    ...overrides.headers,
  }, ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== 'headers')) });
}
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

test('only the exact Apple bootstrap URL is eligible for client relay', () => {
  expect(bootstrapRelayURL(`https://cdn.apple-mapkit.com/ma/bootstrap?${params}`, origin)).toBe(`${origin}/api/mapkit/bootstrap?${params}`);
  for (const url of ['https://evil.example/ma/bootstrap', 'https://cdn.apple-mapkit.com.evil.test/ma/bootstrap', 'https://user@cdn.apple-mapkit.com/ma/bootstrap', 'https://cdn.apple-mapkit.com/ma/bootstrap/other', 'https://cdn.apple-mapkit.com/mk/6/mapkit.core.js'])
    expect(bootstrapRelayURL(url, origin)).toBeNull();
});
test('relays authorization and actual app origin only to a fixed Apple endpoint, without caching', async () => {
  const upstream = vi.fn(async () => Response.json({ accessKey: 'synthetic-ephemeral-key' }, { headers: { 'Set-Cookie': 'apple-cookie' } }));
  vi.stubGlobal('fetch', upstream);
  const response = await worker.fetch(request(), env);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ accessKey: 'synthetic-ephemeral-key' });
  const [url, options] = upstream.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(`https://cdn.apple-mapkit.com/ma/bootstrap?${params}`);
  expect(options.method).toBe('GET'); expect(options.redirect).toBe('manual');
  const headers = new Headers(options.headers);
  expect(headers.get('authorization')).toBe(`Bearer ${jwt}`);
  expect(headers.get('origin')).toBe(origin); expect(headers.get('referer')).toBe(origin + '/');
  for (const name of ['cookie', 'x-forwarded-for', 'cf-connecting-ip']) expect(headers.has(name)).toBe(false);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-nexttime-upstream-status')).toBe('200');
  expect(response.headers.has('set-cookie')).toBe(false);
});
test('rejects foreign origins, methods, arbitrary destinations and duplicate parameters before upstream fetch', async () => {
  const upstream = vi.fn(); vi.stubGlobal('fetch', upstream);
  for (const req of [request({ headers: { Origin: 'https://evil.example' } }), request({ method: 'GET' }),
    request({}, params + '&url=https://evil.example'), request({}, params + '&poi=0'),
    request({ headers: { 'X-NextTime-MapKit-Diagnostic': '' } }), request({ body: 'not-empty' })]) {
    expect((await worker.fetch(req, env)).status).toBeGreaterThanOrEqual(400);
  }
  expect(upstream).not.toHaveBeenCalled();
});
test('preserves an Apple 401 but distinguishes relay errors and prevents credential redirects', async () => {
  const upstream = vi.fn().mockResolvedValueOnce(Response.json({ error: { message: 'Not Authorized' } }, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://evil.example' } }))
    .mockRejectedValueOnce(Error('sensitive raw failure'));
  vi.stubGlobal('fetch', upstream);
  const unauthorized = await worker.fetch(request(), env);
  expect(unauthorized.status).toBe(401); expect(unauthorized.headers.get('x-nexttime-upstream-status')).toBe('401');
  const redirect = await worker.fetch(request(), env);
  expect(redirect.status).toBe(502); expect(redirect.headers.get('x-nexttime-relay-error')).toBe('upstream_redirect');
  expect(redirect.headers.has('location')).toBe(false);
  const failed = await worker.fetch(request(), env);
  expect(failed.status).toBe(502); expect(await failed.text()).not.toContain('sensitive');
});
test('limits diagnostic requests separately and fails closed if the limiter is unavailable', async () => {
  const upstream = vi.fn(); vi.stubGlobal('fetch', upstream);
  const limited = await worker.fetch(request(), { ...env, AUTH_RATE_LIMITER: { limit: async () => ({ success: false }) } });
  expect(limited.status).toBe(429); expect(limited.headers.get('retry-after')).toBe('60');
  expect((await worker.fetch(request(), { APP_ORIGIN: origin })).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
});
test('rejects non-MapKit credentials and oversized upstream responses', async () => {
  const upstream = vi.fn(async () => Response.json({ oversized: 'x'.repeat(300000) })); vi.stubGlobal('fetch', upstream);
  expect((await worker.fetch(request({ headers: { Authorization: 'Bearer account-session' } }), env)).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
  const response = await worker.fetch(request(), env);
  expect(response.status).toBe(502); expect(response.headers.get('x-nexttime-relay-error')).toBe('upstream_invalid');
});

test('data relay keeps access keys out of the local URL and preserves binary tiles', async () => {
  const url = 'https://cdn.apple-mapkit.com/ti/tile?style=7&x=1&y=1&z=3&accessKey=PRIVATE-ACCESS-KEY';
  expect(relayTarget(url, origin, false)).toBeNull();
  const target = relayTarget(url, origin, true)!;
  expect(target.url).toBe(origin + '/api/mapkit/tile');
  expect(target.body).toBe(new URL(url).search.slice(1));
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const upstream = vi.fn(async () => new Response(bytes, { headers: { 'Content-Type': 'image/png' } }));
  vi.stubGlobal('fetch', upstream);
  const input = new Request(target.url, { method: 'POST', headers: { Origin: origin, 'X-NextTime-MapKit-Diagnostic': 'bootstrap-v1' }, body: target.body });
  const response = await worker.fetch(input, { ...env, MAPKIT_RATE_LIMITER: env.AUTH_RATE_LIMITER });
  expect(response.status).toBe(200); expect(response.headers.get('content-type')).toBe('image/png');
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect(upstream.mock.calls[0][0]).toBe(url);
  expect(response.headers.get('cache-control')).toBe('no-store');
});
test('data relay rejects arbitrary resource paths, query keys and missing access keys', async () => {
  const upstream = vi.fn(); vi.stubGlobal('fetch', upstream);
  for (const [path, body] of [['tile', 'url=https://evil.example&accessKey=key'], ['manifest', 'accessKey=one&accessKey=two'], ['tile', 'x=1']]) {
    const response = await worker.fetch(new Request(`${origin}/api/mapkit/${path}`, { method: 'POST', headers: { Origin: origin, 'X-NextTime-MapKit-Diagnostic': 'bootstrap-v1' }, body }), { ...env, MAPKIT_RATE_LIMITER: env.AUTH_RATE_LIMITER });
    expect(response.status).toBe(400);
  }
  expect(relayTarget('https://cdn.apple-mapkit.com/private?accessKey=key', origin, true)).toBeNull();
  expect(upstream).not.toHaveBeenCalled();
});

test.each([
  ['vtile', 'x=1&y=2&z=3&scale=2&style=7&v=1&type=1&tap=1&lang=zh-CN&country=CN&region=&tint=light&emphasis=0&accessKey=PRIVATE-ACCESS'],
  ['ttile', 'x=1&y=2&z=3&scale=2&v=1&accessKey=PRIVATE-ACCESS'],
  ['icon', 'scale=2&subtype=1&tint=light&emphasis=0&style=1&zoom=15&attributes=0&name=test&v=1&accessKey=PRIVATE-ACCESS'],
  ['shield', 'text=G2&id=1&scale=2&variant=1&sizeGroup=1&v=1&accessKey=PRIVATE-ACCESS'],
])('relays observed %s vector resources with their exact query and binary response', async (resource, query) => {
  const appleURL = `https://cdn.apple-mapkit.com/md/v1/${resource}?${query}`;
  const target = relayTarget(appleURL, origin, true);
  expect(target).toEqual({ url: `${origin}/api/mapkit/${resource}`, body: query });
  const bytes = new Uint8Array([0, 255, 17, 128]);
  const upstream = vi.fn(async () => new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
  vi.stubGlobal('fetch', upstream);
  const response = await worker.fetch(new Request(target!.url, { method: 'POST', headers: {
    Origin: origin, 'X-NextTime-MapKit-Diagnostic': 'bootstrap-v1',
  }, body: target!.body }), { ...env, MAPKIT_RATE_LIMITER: env.AUTH_RATE_LIMITER });
  expect(response.status).toBe(200);
  expect(upstream.mock.calls[0][0]).toBe(appleURL);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
});

test('preserves empty 204 map tiles without requiring a MIME type or adding a body', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
  const response = await worker.fetch(new Request(`${origin}/api/mapkit/vtile`, { method: 'POST', headers: {
    Origin: origin, 'X-NextTime-MapKit-Diagnostic': 'bootstrap-v1',
  }, body: 'accessKey=synthetic&x=1&y=2&z=3' }), { ...env, MAPKIT_RATE_LIMITER: env.AUTH_RATE_LIMITER });
  expect(response.status).toBe(204);
  expect(response.headers.get('X-NextTime-Upstream-Status')).toBe('204');
  expect(response.body).toBeNull();
});

test('relays Unicode road shield labels while retaining strict validation for control characters and other fields', async () => {
  const upstream = vi.fn(async () => new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/png' } }));
  vi.stubGlobal('fetch', upstream);
  const send = (text: string, id = '1') => worker.fetch(new Request(`${origin}/api/mapkit/shield`, {
    method: 'POST', headers: { Origin: origin, 'X-NextTime-MapKit-Diagnostic': 'bootstrap-v1' },
    body: new URLSearchParams({ text, id, scale: '2', variant: '1', sizeGroup: '1', v: '1', accessKey: 'synthetic' }),
  }), { ...env, MAPKIT_RATE_LIMITER: env.AUTH_RATE_LIMITER });
  const label = '京港澳高速';
  expect((await send(label)).status).toBe(200);
  expect(new URL(upstream.mock.calls[0][0]).searchParams.get('text')).toBe(label);
  upstream.mockClear();
  for (const value of ['路\n牌', '路\u0000牌', '路\u202e牌', '路\u2028牌', '路'.repeat(129)]) {
    expect((await send(value)).status).toBe(400);
  }
  expect((await send('G2', '中文')).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});
