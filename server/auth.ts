import type {Env} from './types';

const APPLE='https://appleid.apple.com';
const FLOW_COOKIE='__Host-nt_auth';
const SESSION_COOKIE='__Host-nt_session';
const FLOW_SECONDS=600;
const SESSION_SECONDS=3600;
const encoder=new TextEncoder();
const now=()=>Math.floor(Date.now()/1000);
class AuthError extends Error {constructor(public status:number,public code:string){super(code);}}
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
function b64(bytes:Uint8Array){let value='';for(const b of bytes)value+=String.fromCharCode(b);return btoa(value).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');}
function unb64(text:string){if(!/^[A-Za-z0-9_-]+$/.test(text))throw new AuthError(400,'invalid_identity');return Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));}
const token=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const hash=async(value:string)=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))));
function cookie(request:Request,name:string){const values=(request.headers.get('Cookie')??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));if(values.length!==1)return null;const value=values[0].slice(name.length+1);return /^[A-Za-z0-9_-]{43}$/.test(value)?value:null;}
function cookieValue(name:string,value:string,age:number,sameSite='Lax'){return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=${sameSite}; Max-Age=${age}`;}
function redirect(origin:string,result:string,cookies:string[]=[],settings=false){const destination=settings?`/?auth=${result}#settings`:`/validation?auth=${result}`;const headers=new Headers({'Location':origin+destination,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});for(const c of cookies)headers.append('Set-Cookie',c);return new Response(null,{status:303,headers});}
function originOf(env:Env){try{const url=new URL(env.APP_ORIGIN??'');if(url.protocol==='https:'&&url.origin===env.APP_ORIGIN)return url.origin;}catch{}return null;}
export function authStatus(env:Env){const missing:string[]=[];if(!originOf(env))missing.push('APP_ORIGIN');for(const key of ['APPLE_CLIENT_ID','APPLE_TEAM_ID','APPLE_KEY_ID','APPLE_PRIVATE_KEY'] as const)if(!env[key]?.trim())missing.push(key);if(!env.DB)missing.push('DB');if(!env.AUTH_RATE_LIMITER)missing.push('AUTH_RATE_LIMITER');return {configured:missing.length===0,missing};}
async function limitAuth(request:Request,env:Env,route:'start'|'callback'){
 const address=request.headers.get('CF-Connecting-IP');
 const key=address&&/^[a-f0-9:.]{1,45}$/i.test(address)?address:'unknown';
 try{
  if((await env.AUTH_RATE_LIMITER!.limit({key:route+':'+key})).success)return null;
 }catch{return json({error:'auth_unavailable'},503);}
 const response=json({error:'rate_limited'},429);response.headers.set('Retry-After','60');return response;
}
async function limitedText(body:ReadableStream<Uint8Array>|null,max:number){if(!body)return '';const reader=body.getReader();let total=0;const chunks:Uint8Array[]=[];try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw new AuthError(413,'body_too_large');}chunks.push(value);}const out=new Uint8Array(total);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return new TextDecoder('utf-8',{fatal:true}).decode(out);}finally{reader.releaseLock();}}
async function appleJson(url:string,init:RequestInit={}){
 let response:Response;
 // Workers supports manual redirects; the status check below rejects them.
 try{response=await fetch(url,{...init,redirect:'manual',signal:AbortSignal.timeout(15000)});}catch{throw new AuthError(503,'apple_unavailable');}
 if(!response.ok)throw new AuthError(400,'apple_rejected');
 let value;
 try{value=JSON.parse(await limitedText(response.body,65536));}catch{throw new AuthError(503,'apple_unavailable');}
 if(!value||typeof value!=='object')throw new AuthError(400,'invalid_identity');
 return value;
}
async function clientSecret(env:Env){const header=b64(encoder.encode(JSON.stringify({alg:'ES256',kid:env.APPLE_KEY_ID})));const body=b64(encoder.encode(JSON.stringify({iss:env.APPLE_TEAM_ID,iat:now(),exp:now()+300,aud:APPLE,sub:env.APPLE_CLIENT_ID})));const pem=env.APPLE_PRIVATE_KEY!.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');const bytes=Uint8Array.from(atob(pem),c=>c.charCodeAt(0));const key=await crypto.subtle.importKey('pkcs8',bytes,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,encoder.encode(header+'.'+body));return header+'.'+body+'.'+b64(new Uint8Array(signature));}
async function verifyIdentity(jwt:unknown,env:Env,nonce:string){
 if(typeof jwt!=='string'||jwt.length>16384)throw new AuthError(400,'invalid_identity');
 const parts=jwt.split('.');if(parts.length!==3)throw new AuthError(400,'invalid_identity');
 const header=JSON.parse(new TextDecoder().decode(unb64(parts[0])));
 const claims=JSON.parse(new TextDecoder().decode(unb64(parts[1])));
 if(header.alg!=='RS256'||typeof header.kid!=='string'||header.crit!==undefined)throw new AuthError(400,'invalid_identity');
 const keys=await appleJson(APPLE+'/auth/keys');
 const matches=Array.isArray(keys.keys)?keys.keys.filter((k:JsonWebKey&{kid?:string})=>k.kid===header.kid&&k.kty==='RSA'&&k.alg==='RS256'&&k.use==='sig'):[];
 if(matches.length!==1)throw new AuthError(400,'invalid_identity');
 const key=await crypto.subtle.importKey('jwk',matches[0],{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
 if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,unb64(parts[2]),encoder.encode(parts[0]+'.'+parts[1])))throw new AuthError(400,'invalid_identity');
 if(claims.iss!==APPLE||claims.aud!==env.APPLE_CLIENT_ID||claims.nonce!==nonce||typeof claims.sub!=='string'||!claims.sub||claims.sub.length>255||!Number.isSafeInteger(claims.exp)||claims.exp<=now()||!Number.isSafeInteger(claims.iat)||claims.iat>now()+60||claims.iat<now()-600)throw new AuthError(400,'invalid_identity');
 return claims.sub as string;
}
export async function requireSession(request:Request,env:Env):Promise<{userId:string}|null>{
 if(!env.DB)return null;
 const value=cookie(request,SESSION_COOKIE);if(!value)return null;
 return env.DB.prepare('SELECT user_id AS userId FROM auth_sessions WHERE token_hash = ? AND expires_at > ?').bind(await hash(value),now()).first<{userId:string}>();
}
export async function handleAuth(request:Request,env:Env):Promise<Response|null>{
 const path=new URL(request.url).pathname;
 const methods:Record<string,string>={'/api/auth/start':'POST','/api/auth/callback':'POST','/api/session':'GET','/api/logout':'POST'};
 if(!methods[path])return null;
 if(request.method!==methods[path])return json({error:'method_not_allowed'},405);
 const origin=originOf(env);
 if(path!=='/api/auth/callback'&&request.method==='POST'&&(!origin||request.headers.get('Origin')!==origin))return json({error:'origin_rejected'},403);
 if(!authStatus(env).configured)return json({error:'auth_not_configured',...authStatus(env)},503);
 if(path==='/api/auth/start'||path==='/api/auth/callback'){
  const limited=await limitAuth(request,env,path.endsWith('/start')?'start':'callback');if(limited)return limited;
 }
 const db=env.DB!;
 let returnToSettings=false;
 try{
  if(path==='/api/session')return json({user:await requireSession(request,env),...authStatus(env)});
  if(path==='/api/logout'){
   const value=cookie(request,SESSION_COOKIE);if(value)await db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await hash(value)).run();
   const response=json({ok:true});response.headers.append('Set-Cookie',cookieValue(SESSION_COOKIE,'',0));response.headers.append('Set-Cookie',cookieValue(FLOW_COOKIE,'',0,'None'));return response;
  }
  if(path==='/api/auth/start'){
   const state=token(),binding=token(),nonce=token();
   const flowNonce=new URL(request.url).searchParams.get('return')==='settings'?`settings:${nonce}`:nonce;
   await db.prepare('DELETE FROM auth_flows WHERE expires_at <= ?').bind(now()).run();
   await db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').bind(now()).run();
   const previous=cookie(request,FLOW_COOKIE);if(previous)await db.prepare('DELETE FROM auth_flows WHERE binding_hash = ?').bind(await hash(previous)).run();
   await db.prepare('INSERT INTO auth_flows(state_hash,binding_hash,nonce,expires_at) VALUES(?,?,?,?)').bind(await hash(state),await hash(binding),flowNonce,now()+FLOW_SECONDS).run();
   const url=new URL(APPLE+'/auth/authorize');url.search=new URLSearchParams({client_id:env.APPLE_CLIENT_ID!,redirect_uri:origin+'/api/auth/callback',response_type:'code',response_mode:'form_post',state,nonce}).toString();
   return new Response(null,{status:303,headers:{'Location':url.toString(),'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Set-Cookie':cookieValue(FLOW_COOKIE,binding,FLOW_SECONDS,'None')}});
  }
  if(!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/x-www-form-urlencoded'))return json({error:'unsupported_media_type'},415);
  const form=new URLSearchParams(await limitedText(request.body,16384));
  for(const name of ['state','code','error'])if(form.getAll(name).length>1)throw new AuthError(400,'invalid_callback');
  const state=form.get('state'),binding=cookie(request,FLOW_COOKIE);
  if(!state||!/^[A-Za-z0-9_-]{43}$/.test(state)||!binding)throw new AuthError(400,'invalid_state');
  const flow=await db.prepare('DELETE FROM auth_flows WHERE state_hash = ? AND binding_hash = ? AND expires_at > ? RETURNING nonce').bind(await hash(state),await hash(binding),now()).first<{nonce:string}>();
  if(!flow)throw new AuthError(400,'invalid_state');
  returnToSettings=flow.nonce.startsWith('settings:');
  const nonce=returnToSettings?flow.nonce.slice('settings:'.length):flow.nonce;
  const clearFlow=cookieValue(FLOW_COOKIE,'',0,'None');
  if(form.get('error'))return redirect(origin!,'cancelled',[clearFlow],returnToSettings);
  const code=form.get('code');if(!code||code.length>4096)throw new AuthError(400,'invalid_callback');
  let secret:string;
  try{secret=await clientSecret(env);}catch{throw new AuthError(503,'auth_signing_unavailable');}
  const result=await appleJson(APPLE+'/auth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.APPLE_CLIENT_ID!,client_secret:secret,code,grant_type:'authorization_code',redirect_uri:origin+'/api/auth/callback'})});
  const subject=await verifyIdentity(result.id_token,env,nonce);
  await db.prepare('INSERT INTO auth_users(id,apple_subject,created_at) VALUES(?,?,?) ON CONFLICT(apple_subject) DO NOTHING').bind(crypto.randomUUID(),subject,now()).run();
  const user=await db.prepare('SELECT id FROM auth_users WHERE apple_subject = ?').bind(subject).first<{id:string}>();
  if(!user)throw new AuthError(503,'auth_unavailable');
  const previous=cookie(request,SESSION_COOKIE);if(previous)await db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await hash(previous)).run();
  const session=token();await db.prepare('INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await hash(session),user.id,now()+SESSION_SECONDS).run();
  return redirect(origin!,'success',[clearFlow,cookieValue(SESSION_COOKIE,session,SESSION_SECONDS)],returnToSettings);
 }catch(error){
  if(returnToSettings&&origin)return redirect(origin,'failed',[cookieValue(FLOW_COOKIE,'',0,'None')],true);
  const response=json({error:error instanceof AuthError?error.code:'auth_failed'},error instanceof AuthError?error.status:400);
  if(path==='/api/auth/callback')response.headers.append('Set-Cookie',cookieValue(FLOW_COOKIE,'',0,'None'));
  return response;
 }
}
