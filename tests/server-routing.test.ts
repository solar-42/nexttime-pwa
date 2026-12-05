import {it,expect} from 'vitest';
import worker from '../server/index';
it('never sends unauthenticated API routes through static fallback',async()=>{const env={APP_ORIGIN:'https://example.com',ASSETS:{fetch:async()=>new Response('static')}};const res=await worker.fetch(new Request('https://example.com/api/probe/text'),env);expect(res.status).toBe(503);expect(res.headers.get('cache-control')).toContain('no-store');const unknown=await worker.fetch(new Request('https://example.com/api/unknown'),env);expect(unknown.status).toBe(404);expect(await unknown.text()).not.toContain('static');});
it('reports readiness without revealing configured key values',async()=>{const res=await worker.fetch(new Request('https://example.com/api/status'),{APPLE_PRIVATE_KEY:'secret-test'});expect(await res.json()).toMatchObject({authConfigured:false,database:false});});
it('rejects cross-origin mutation before touching database',async()=>{const res=await worker.fetch(new Request('https://example.com/api/probe/text',{method:'PUT',headers:{Origin:'https://evil.example'}}),{APP_ORIGIN:'https://example.com'});expect(res.status).toBe(403);});
it('serves only non-API paths from assets',async()=>{const res=await worker.fetch(new Request('https://example.com/'),{ASSETS:{fetch:async()=>new Response('static')}});expect(await res.text()).toBe('static');});

it('retires Apple and OSM map services', async()=>{for(const path of ['/api/mapkit/bootstrap','/api/mapkit/tile','/api/osm/search'])expect((await worker.fetch(new Request('https://example.com'+path),{})).status).toBe(404);});
