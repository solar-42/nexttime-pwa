import {afterEach,expect,test,vi} from 'vitest';
import worker from '../server/index';
const origin='https://fddm.solar42.cc';
const env={APP_ORIGIN:origin,CATALOG_RATE_LIMITER:{limit:async()=>({success:true})}};
const req=(path='/latest.json',init:RequestInit={})=>new Request(origin+'/api/catalog'+path,init);
afterEach(()=>{vi.unstubAllGlobals();});
test('serves the fixed public release through approved redirects, retaining gzip bytes and omitting credentials',async()=>{
 const bytes=new Uint8Array([31,139,8,0,255]);
 const upstream=vi.fn().mockResolvedValueOnce(new Response(null,{status:302,headers:{location:'https://release-assets.githubusercontent.com/github-production-release-asset/123/file?sig=test'}}))
 .mockResolvedValueOnce(new Response(bytes,{headers:{'Content-Type':'application/octet-stream',ETag:'"test"','Set-Cookie':'unwanted'}}));vi.stubGlobal('fetch',upstream);
 const result=await worker.fetch(req('/releases/1/snapshot.ndjson.gz',{headers:{Cookie:'private',Authorization:'Bearer private'}}),env);
 expect(result.status).toBe(200);expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
 expect(result.headers.get('content-type')).toBe('application/gzip');expect(result.headers.has('content-encoding')).toBe(false);expect(result.headers.has('set-cookie')).toBe(false);
 expect(upstream.mock.calls[0][0]).toBe('https://github.com/solar-42/fddm/releases/download/catalog-r1/snapshot.ndjson.gz');
 const headers=new Headers(upstream.mock.calls[0][1].headers);expect(headers.has('cookie')).toBe(false);expect(headers.has('authorization')).toBe(false);
});
test('rejects arbitrary URLs, query strings, cross-site requests and unsupported methods before contacting upstream',async()=>{
 const upstream=vi.fn();vi.stubGlobal('fetch',upstream);
 for(const r of [req('/latest.json?url=https://evil.test'),req('/releases/1/secret'),req('/latest.json',{method:'POST'}),req('/latest.json',{headers:{Origin:'https://evil.test'}}),req('/latest.json',{headers:{'Sec-Fetch-Site':'cross-site'}})]) expect((await worker.fetch(r,env)).status).toBeGreaterThanOrEqual(400);
 expect(upstream).not.toHaveBeenCalled();
});
test('does not follow redirects to unrelated hosts or another repository',async()=>{
 for(const location of ['https://evil.test/data','https://github.com/other/repo/releases/download/r1/file','http://release-assets.githubusercontent.com/file']){
 const upstream=vi.fn(async()=>new Response(null,{status:302,headers:{location}}));vi.stubGlobal('fetch',upstream);
 expect((await worker.fetch(req(),env)).status).toBe(502);expect(upstream).toHaveBeenCalledTimes(1);
 }
});
test('bounds downloads and preserves missing and throttled asset statuses',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array(17000))));expect((await worker.fetch(req(),env)).status).toBe(502);
 for(const status of [404,429]){vi.stubGlobal('fetch',vi.fn(async()=>new Response('raw error',{status,headers:{'retry-after':'120'}})));const r=await worker.fetch(req(),env);expect(r.status).toBe(status);expect(await r.text()).not.toContain('raw error');if(status===429)expect(r.headers.get('retry-after')).toBe('120');}
 expect((await worker.fetch(req(),{APP_ORIGIN:origin})).status).toBe(503);
});
