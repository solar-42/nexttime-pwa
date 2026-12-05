import { describe, expect, it, vi } from 'vitest';
import { handleAmap } from '../server/amap';
const origin = 'https://fddm.solar42.cc';
const env = { APP_ORIGIN: origin, AMAP_JS_KEY: 'public-key', AMAP_SECURITY_CODE: 'private-security-code' };
const request = (path: string, referer = origin + '/') => new Request(origin + path, { headers: { Referer: referer } });
describe('AMap diagnostic service proxy', () => {
  it('relays reverse geocoding through the existing credential-protected allowlist', async()=>{
    const fetcher=vi.fn(async()=>Response.json({status:'1',regeocode:{formatted_address:'北京市'}}));
    const response=await handleAmap(request('/_AMapService/v3/geocode/regeo?location=116.4,39.9'),env,fetcher);
    expect(response.status).toBe(200);
    const upstream=fetcher.mock.calls[0][0] as URL;
    expect(upstream.pathname).toBe('/v3/geocode/regeo');
    expect(upstream.searchParams.get('location')).toBe('116.4,39.9');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
  it('exposes the browser key but never the security code', async () => {
    const response = await handleAmap(request('/api/amap/config'), env);
    expect(await response.json()).toEqual({ key: env.AMAP_JS_KEY, serviceHost: origin + '/_AMapService' });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
  it('rejects foreign callers, unknown paths, invalid callbacks and unsupported methods', async () => {
    const fetcher = vi.fn();
    expect((await handleAmap(request('/_AMapService/v3/place/text', 'https://other.test/'), env, fetcher)).status).toBe(403);
    expect((await handleAmap(request('/_AMapService/https://other.test'), env, fetcher)).status).toBe(404);
    expect((await handleAmap(request('/_AMapService/v3/place/text?callback=alert(1)'), env, fetcher)).status).toBe(400);
    expect((await handleAmap(new Request(origin + '/api/amap/config', { method: 'POST' }), env, fetcher)).status).toBe(405);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('overwrites credentials, preserves SDK parameters and strips secret echoes and upstream headers', async () => {
    const fetcher = vi.fn(async () => new Response('callback({"echo":"private-security-code"})', { headers: { 'Set-Cookie': 'sensitive=1' } }));
    const response = await handleAmap(request('/_AMapService/v3/place/text?key=attacker&key=duplicate&jscode=bad&callback=callback&keywords=北京'), env, fetcher);
    const [url, options] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.origin).toBe('https://restapi.amap.com');
    expect(url.searchParams.getAll('key')).toEqual([env.AMAP_JS_KEY]);
    expect(url.searchParams.get('jscode')).toBe(env.AMAP_SECURITY_CODE);
    expect(url.searchParams.get('keywords')).toBe('北京');
    expect(options.redirect).toBe('manual');
    expect(await response.text()).not.toContain(env.AMAP_SECURITY_CODE);
    expect(response.headers.has('Set-Cookie')).toBe(false);
    expect(response.headers.get('Content-Type')).toContain('javascript');
  });
  it('fails closed on redirects, upstream errors, missing secrets and rate limits', async () => {
    const req = request('/_AMapService/v3/log/init');
    expect((await handleAmap(req, env, async () => new Response(null, { status: 302, headers: { Location: 'https://other.test' } }))).status).toBe(502);
    expect((await handleAmap(req, env, async () => { throw Error('secret URL'); })).status).toBe(502);
    expect((await handleAmap(req, { APP_ORIGIN: origin })).status).toBe(503);
    const fetcher = vi.fn();
    expect((await handleAmap(req, { ...env, AMAP_RATE_LIMITER: { limit: async () => ({ success: false }) } }, fetcher)).status).toBe(429);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
