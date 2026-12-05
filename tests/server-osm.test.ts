import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleOsmSearch } from '../server/osm-search';
function database() {
 const sqlite = new DatabaseSync(':memory:');
 sqlite.exec(readFileSync(new URL('../migrations/0003_osm_search.sql',import.meta.url),'utf8'));
 return {prepare(sql:string){let args:unknown[]=[];return {bind(...v:unknown[]){args=v;return this;},async first(){return sqlite.prepare(sql).get(...args as any[])??null;},async run(){return sqlite.prepare(sql).run(...args as any[]);}};}};
}
const origin='https://fddm.solar42.cc';
const req=(q:unknown,site=origin)=>new Request(origin+'/api/osm/search',{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify({query:q})});
const result=[{lat:'39.9',lon:'116.3',display_name:'北京大学',boundingbox:['39','40','116','117']}];
describe('OSM click search relay',()=>{
 it('rejects cross-origin and invalid input without contacting upstream',async()=>{
  const fetcher=vi.fn(); const env={APP_ORIGIN:origin,DB:database() as any};
  expect((await handleOsmSearch(req('北京','https://other.example'),env,fetcher)).status).toBe(403);
  expect((await handleOsmSearch(req(''),env,fetcher)).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
 });
 it('caches identical queries and blocks other queries during the global cooldown',async()=>{
  const fetcher=vi.fn(async(..._args: any[])=>Response.json(result)); const env={APP_ORIGIN:origin,DB:database() as any};
  const first=await handleOsmSearch(req('北京大学'),env,fetcher);expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({cached:false,results:[{lat:39.9,lon:116.3,name:'北京大学'}]});
  expect(await (await handleOsmSearch(req(' 北京大学 '),env,fetcher)).json()).toMatchObject({cached:true});
  expect((await handleOsmSearch(req('上海'),env,fetcher)).status).toBe(429);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({redirect:'manual'});
 });
 it('allows only one in-flight upstream request across callers',async()=>{
  const db=database(); let complete!:()=>void;let started!:()=>void;
  const begun=new Promise<void>(r=>started=r); const wait=new Promise<void>(r=>complete=r);
  const fetcher=vi.fn(async()=>{started();await wait;return Response.json(result);});
  const env={APP_ORIGIN:origin,DB:db as any};const pending=handleOsmSearch(req('北京'),env,fetcher);await begun;
  expect((await handleOsmSearch(req('上海'),env,fetcher)).status).toBe(429);complete();await pending;
  expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('does not follow upstream redirects',async()=>{
  const fetcher=vi.fn(async()=>new Response(null,{status:302,headers:{Location:'https://other.example'}}));
  const response=await handleOsmSearch(req('北京'),{APP_ORIGIN:origin,DB:database() as any},fetcher);
  expect(response.status).toBe(502);expect(await response.json()).toMatchObject({phase:'upstream',upstreamStatus:302});expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it('does not cache upstream failures or invalid coordinates',async()=>{
  const env={APP_ORIGIN:origin,DB:database() as any};
  expect((await handleOsmSearch(req('北京'),env,async()=>new Response('busy',{status:503}))).status).toBe(502);
  const env2={APP_ORIGIN:origin,DB:database() as any};
  expect(await (await handleOsmSearch(req('北京'),env2,async()=>Response.json([{lat:'NaN',lon:'116',display_name:'bad'}]))).json()).toMatchObject({results:[]});
 });
});
