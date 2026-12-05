import {beforeAll,beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {authStatus,handleAuth,requireSession} from '../server/auth';
import type {Env} from '../server/types';
const origin='https://example.com';
const enc=(x:unknown)=>Buffer.from(typeof x==='string'?x:JSON.stringify(x)).toString('base64url');
let rsa:CryptoKeyPair,pem:string,jwk:JsonWebKey,db:DatabaseSync,env:Env;
let claims:Record<string,unknown>,badSignature=false;
beforeAll(async()=>{
 rsa=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 jwk=await crypto.subtle.exportKey('jwk',rsa.publicKey);
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
});
beforeEach(()=>{
 db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_auth.sql',import.meta.url),'utf8'));
 const adapter={prepare:(sql:string)=>{let values:unknown[]=[];const q={bind:(...v:unknown[])=>{values=v;return q;},first:async()=>db.prepare(sql).get(...values as any[])??null,run:async()=>{db.prepare(sql).run(...values as any[]);return {success:true};}};return q;}};
 env={DB:adapter as any,APP_ORIGIN:origin,APPLE_CLIENT_ID:'com.example.web',APPLE_TEAM_ID:'TEAM123456',APPLE_KEY_ID:'KEY1234567',APPLE_PRIVATE_KEY:pem,AUTH_RATE_LIMITER:{limit:async()=>({success:true})}};
 claims={};badSignature=false;
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  if(String(url)==='https://appleid.apple.com/auth/keys')return Response.json({keys:[{...jwk,kid:'test-key',alg:'RS256',use:'sig'}]});
  if(String(url)==='https://appleid.apple.com/auth/token'){
   const header=enc({alg:'RS256',kid:'test-key'}),body=enc({iss:'https://appleid.apple.com',aud:env.APPLE_CLIENT_ID,sub:'apple-user-1',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+600,...claims});
   const bytes=new TextEncoder().encode(header+'.'+body);
   const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',rsa.privateKey,bytes);
   return Response.json({id_token:header+'.'+body+'.'+(badSignature?enc('wrong'):Buffer.from(sig).toString('base64url'))});
  }
  throw Error('unexpected network');
 }));
});
afterEach(()=>{vi.unstubAllGlobals();db.close();});
const request=(path:string,method='GET',body?:string,cookie?:string,requestOrigin=origin)=>new Request(origin+path,{method,headers:{...(method==='POST'?{'Origin':requestOrigin,'Content-Type':'application/x-www-form-urlencoded'}:{}),...(cookie?{'Cookie':cookie}:{})},body});
async function start(query=''){const res=(await handleAuth(request('/api/auth/start'+query,'POST'),env))!;expect(res.status).toBe(303);const url=new URL(res.headers.get('location')!);claims.nonce=url.searchParams.get('nonce');return {state:url.searchParams.get('state')!,cookie:res.headers.get('set-cookie')!.split(';')[0]};}
async function callback(state:string,cookie:string){return (await handleAuth(request('/api/auth/callback','POST',new URLSearchParams({state,code:'synthetic-code'}).toString(),cookie,'https://appleid.apple.com'),env))!;}
describe('Apple auth',()=>{
 it('distinguishes an unusable signing key without sending the authorization code or exposing the key',async()=>{
  const flow=await start();env.APPLE_PRIVATE_KEY='synthetic!invalid!private!key';
  const res=await callback(flow.state,flow.cookie);
  expect(res.status).toBe(503);expect(await res.json()).toEqual({error:'auth_signing_unavailable'});
  expect(fetch).not.toHaveBeenCalled();expect(db.prepare('SELECT count(*) AS n FROM auth_sessions').get()?.n).toBe(0);
 });
 it('distinguishes Apple connectivity failures without exposing the network error',async()=>{
  const flow=await start();vi.mocked(fetch).mockRejectedValueOnce(new TypeError('synthetic network error'));
  const res=await callback(flow.state,flow.cookie);
  expect(res.status).toBe(503);expect(await res.json()).toEqual({error:'apple_unavailable'});
  expect(db.prepare('SELECT count(*) AS n FROM auth_sessions').get()?.n).toBe(0);
 });
 it('keeps Apple authorization code rejection distinct from a connectivity failure',async()=>{
  const flow=await start();vi.mocked(fetch).mockResolvedValueOnce(Response.json({error:'invalid_grant'},{status:400}));
  const res=await callback(flow.state,flow.cookie);
  expect(res.status).toBe(400);expect(await res.json()).toEqual({error:'apple_rejected'});
 });
 it('rejects Apple redirects without following them with the signed token request',async()=>{
  const flow=await start();
  vi.mocked(fetch).mockImplementationOnce(async(_url,options)=>{
   // workerd does not support the "error" redirect mode accepted by Node.
   if(options?.redirect!=='manual')throw new TypeError('expected a manual redirect policy');
   return Response.redirect('https://example.invalid/redirected',307);
  });
  const res=await callback(flow.state,flow.cookie);
  expect(res.status).toBe(400);expect(await res.json()).toEqual({error:'apple_rejected'});
  expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('fails closed with missing config without exposing secret material',async()=>{const incomplete={...env,APPLE_PRIVATE_KEY:undefined};expect(authStatus(incomplete).configured).toBe(false);const res=(await handleAuth(request('/api/auth/start','POST'),incomplete))!;expect(res.status).toBe(503);expect(await res.text()).not.toContain('BEGIN');});
 it('rejects a denied start before any D1 work and returns a retry interval',async()=>{
  const limit=vi.fn(async()=>({success:false}));const prepare=vi.spyOn(env.DB!,'prepare');
  const req=request('/api/auth/start','POST');req.headers.set('CF-Connecting-IP','192.0.2.1');
  const res=(await handleAuth(req,{...env,AUTH_RATE_LIMITER:{limit}}))!;
  expect(res.status).toBe(429);expect(res.headers.get('Retry-After')).toBe('60');expect(limit).toHaveBeenCalledWith({key:'start:192.0.2.1'});expect(prepare).not.toHaveBeenCalled();
 });
 it('leaves a valid state usable after a rate-limited callback',async()=>{
  const flow=await start();const original=env.AUTH_RATE_LIMITER;
  const limit=vi.fn(async()=>({success:false}));env.AUTH_RATE_LIMITER={limit};
  expect((await callback(flow.state,flow.cookie)).status).toBe(429);
  expect(limit).toHaveBeenCalledWith({key:'callback:unknown'});expect(fetch).not.toHaveBeenCalled();
  env.AUTH_RATE_LIMITER=original;expect((await callback(flow.state,flow.cookie)).status).toBe(303);
 });
 it('fails closed without a working limiter before touching D1',async()=>{
  const prepare=vi.spyOn(env.DB!,'prepare');
  for(const limiter of [undefined,{limit:async()=>{throw Error('binding unavailable');}}]){
   const res=(await handleAuth(request('/api/auth/start','POST'),{...env,AUTH_RATE_LIMITER:limiter}))!;
   expect(res.status).toBe(503);expect(await res.text()).not.toContain('binding unavailable');
  }
  expect(prepare).not.toHaveBeenCalled();
 });
 it('rejects cross-origin start and logout',async()=>{for(const path of ['/api/auth/start','/api/logout'])expect((await handleAuth(request(path,'POST',undefined,undefined,'https://evil.example'),env))!.status).toBe(403);});
 it('requires a bound browser cookie and consumes state once',async()=>{const flow=await start();expect((await callback(flow.state,'__Host-nt_auth=wrong')).status).toBe(400);const good=await callback(flow.state,flow.cookie);expect(good.status).toBe(303);expect(good.headers.get('location')).toBe(origin+'/validation?auth=success');expect((await callback(flow.state,flow.cookie)).status).toBe(400);});
 it('creates an opaque session after verified signature and identity; logout revokes it',async()=>{const flow=await start();const res=await callback(flow.state,flow.cookie);const cookies=res.headers.getSetCookie();const cookie=cookies.find(x=>x.startsWith('__Host-nt_session='))!.split(';')[0];expect(cookie).not.toContain('apple-user');const user=await requireSession(request('/api/session','GET',undefined,cookie),env);expect(user?.userId).toBeTruthy();expect(db.prepare('SELECT count(*) AS n FROM auth_users').get()?.n).toBe(1);const logout=(await handleAuth(request('/api/logout','POST',undefined,cookie),env))!;expect(logout.status).toBe(200);expect(await requireSession(request('/api/session','GET',undefined,cookie),env)).toBeNull();});
 it.each([{iss:'https://evil.example'},{aud:'wrong-client'},{exp:1},{nonce:'wrong'},{sub:''},{iat:9999999999}])('rejects invalid identity claim %j',async(change)=>{const flow=await start();Object.assign(claims,change);expect((await callback(flow.state,flow.cookie)).status).toBe(400);expect(db.prepare('SELECT count(*) AS n FROM auth_sessions').get()?.n).toBe(0);});
 it('rejects forged signature',async()=>{const flow=await start();badSignature=true;expect((await callback(flow.state,flow.cookie)).status).toBe(400);});
 it('rejects expired state',async()=>{const flow=await start();db.exec('UPDATE auth_flows SET expires_at=1');expect((await callback(flow.state,flow.cookie)).status).toBe(400);});
 it('rejects expired session',async()=>{const flow=await start();const res=await callback(flow.state,flow.cookie);const cookie=res.headers.getSetCookie().find(x=>x.startsWith('__Host-nt_session='))!.split(';')[0];db.exec('UPDATE auth_sessions SET expires_at=1');expect(await requireSession(request('/api/session','GET',undefined,cookie),env)).toBeNull();});
 it('limits callback body before parsing it',async()=>{expect((await handleAuth(request('/api/auth/callback','POST','x'.repeat(20000)),env))!.status).toBe(413);});
 it('rejects duplicate callback parameters',async()=>{const flow=await start();const res=(await handleAuth(request('/api/auth/callback','POST',new URLSearchParams({state:flow.state,code:'a'}).toString()+'&code=b',flow.cookie),env))!;expect(res.status).toBe(400);});
 it('cleans up provider cancellation without minting a session',async()=>{const flow=await start();const res=(await handleAuth(request('/api/auth/callback','POST',new URLSearchParams({state:flow.state,error:'access_denied'}).toString(),flow.cookie,'https://appleid.apple.com'),env))!;expect(res.status).toBe(303);expect(res.headers.get('location')).toBe(origin+'/validation?auth=cancelled');expect(db.prepare('SELECT count(*) AS n FROM auth_sessions').get()?.n).toBe(0);});
 it('does not treat unknown routes or wrong methods as a successful login',async()=>{expect(await handleAuth(request('/other'),env)).toBeNull();expect((await handleAuth(request('/api/auth/start'),env))!.status).toBe(405);});
});


it('returns product login to settings and binds the destination to the verified flow',async()=>{
 const product=await start('?return=settings');
 const response=await callback(product.state,product.cookie);
 expect(response.status).toBe(303);
 expect(response.headers.get('Location')).toBe(origin+'/?auth=success#settings');
 const other=await start('?return=https%3A%2F%2Fexample.net');
 const fallback=await callback(other.state,other.cookie);
 expect(fallback.headers.get('Location')).toBe(origin+'/validation?auth=success');
});
