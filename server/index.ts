import {handleAmap} from './amap';
import {handleSharing} from './sharing/router';
import {handleCatalogRelay} from './catalog-relay';
import {authStatus,handleAuth,requireSession} from './auth';
import type {Env} from './types';
import {TextStore,parseTextWrite} from './text';
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
async function readBody(request:Request){
 if(!request.headers.get('content-type')?.startsWith('application/json'))throw Error('invalid_body');
 const reader=request.body?.getReader();if(!reader)throw Error('invalid_body');let length=0;const chunks:Uint8Array[]=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>45000)throw Error('body_too_large');chunks.push(value);}}finally{await reader.cancel();}
 const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export default {async fetch(request:Request,env:Env,context?:{waitUntil(work:Promise<unknown>):void}):Promise<Response>{
 const path=new URL(request.url).pathname;
 if(path.startsWith('/catalog/'))return new Response('Not found',{status:404});
 if(path.startsWith('/_AMapService/'))return handleAmap(request,env);
 if(!path.startsWith('/api/'))return env.ASSETS?.fetch(request)??new Response('Not found',{status:404});
 try{
  const sharing=await handleSharing(request,env,context?{defer:work=>context.waitUntil(work)}:{});if(sharing)return sharing;
  if(path==='/api/amap/config')return await handleAmap(request,env);
  if(path.startsWith('/api/catalog/'))return await handleCatalogRelay(request,env);
  if(path==='/api/status')return request.method==='GET'?json({authConfigured:authStatus(env).configured,database:!!env.DB,mediaStorage:false}):json({error:'method_not_allowed'},405);
  const auth=await handleAuth(request,env);if(auth)return auth;
  if(path!=='/api/probe/text')return json({error:'not_found'},404);
  if(!['GET','PUT'].includes(request.method))return json({error:'method_not_allowed'},405);
  if(request.method==='PUT'&&(!env.APP_ORIGIN||request.headers.get('origin')!==env.APP_ORIGIN))return json({error:'origin_rejected'},403);
  if(!env.DB||!authStatus(env).configured)return json({error:'configuration_required'},503);
  const session=await requireSession(request,env);if(!session)return json({error:'authentication_required'},401);
  if(request.headers.get('X-NextTime-Probe-User')!==session.userId)return json({error:'account_changed'},409);
  const store=new TextStore(env.DB);
  if(request.method==='GET')return json(await store.read(session.userId));
  let value;try{value=parseTextWrite(await readBody(request));}catch(error){return json({error:'invalid_body'},error instanceof Error&&error.message==='body_too_large'?413:400);}
  const saved=await store.write(session.userId,value);return saved?json(saved):json({error:'revision_conflict'},409);
 }catch{return json({error:'service_unavailable'},503);}
}};
