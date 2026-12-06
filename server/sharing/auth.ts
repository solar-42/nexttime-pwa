import type {SharingEnv} from './types';
import {publisherAuthReady,validOrigin} from './config';
import {hmac,verifyHmac,randomToken,randomCode,normalizeEmail,emailLookup,encryptEmail} from './crypto';
import {fail,jsonBody} from './errors';
import {ResendMailSender,type MailSender} from './mail';

export interface AuthDependencies {now?:()=>number;mail?:MailSender;defer?:(work:Promise<void>)=>void}
interface SessionRow {id:string;displayName:string;role:'publisher'|'reviewer'|'admin';status:string;csrfDigest:string;inviteState:string|null;inviteExpires:number|null}
const cookieName='__Host-nt_publisher';
const time=(deps:AuthDependencies)=>Math.floor((deps.now??(()=>Date.now()/1000))());
const neutral={message:'如该邮箱可用于 NextTime 登录，我们会尝试发送验证码；未收到时请稍后重试。'};
function configured(env:SharingEnv){if(!env.SHARING_DB||(env.SHARING_AUTH_KEY?.length??0)<32||!validOrigin(env.APP_ORIGIN))return fail('configuration_required',503);return env.SHARING_DB;}
function origin(request:Request,env:SharingEnv){if(!env.APP_ORIGIN||request.headers.get('origin')!==env.APP_ORIGIN)fail('origin_rejected',403);}
const cookie=(token:string,age=604800)=>`${cookieName}=${token}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
async function rateLimit(env:SharingEnv,scope:string,subject:string,now:number,window:number,maximum:number){
 const result=await env.SHARING_DB!.prepare('INSERT INTO sharing_rate_limits(scope,subject_digest,window_start,count) VALUES(?,?,?,1) ON CONFLICT(scope,subject_digest,window_start) DO UPDATE SET count=count+1 WHERE count<?').bind(scope,subject,Math.floor(now/window)*window,maximum).run();
 if(result.meta.changes!==1)fail('rate_limited',429);
}
async function ipDigest(request:Request,env:SharingEnv){return hmac(env.SHARING_AUTH_KEY!,'publisher-ip',request.headers.get('CF-Connecting-IP')??'unknown');}
async function eligible(env:SharingEnv,lookup:string,now:number){
 const identity=await env.SHARING_DB!.prepare('SELECT p.status FROM publisher_identities i JOIN publishers p ON p.id=i.publisher_id WHERE i.email_lookup=?').bind(lookup).first<{status:string}>();
 if(identity)return identity.status!=='deleted';
 return !!await env.SHARING_DB!.prepare("SELECT id FROM publisher_invites WHERE email_lookup=? AND state='active' AND (expires_at IS NULL OR expires_at>?)").bind(lookup,now).first();
}
async function challenge(request:Request,env:SharingEnv,deps:AuthDependencies){
 if(!publisherAuthReady(env))return fail('configuration_required',503);
 const {email:value}=await jsonBody(request,['email']);const email=normalizeEmail(value);const now=time(deps),db=configured(env);const lookup=await emailLookup(env,email);
 await rateLimit(env,'challenge-ip',await ipDigest(request,env),now,3600,20);
 await rateLimit(env,'challenge-email',lookup,now,3600,5);
 const cooldown=await db.prepare('INSERT INTO publisher_email_cooldowns(email_lookup,next_allowed_at) VALUES(?,?) ON CONFLICT(email_lookup) DO UPDATE SET next_allowed_at=excluded.next_allowed_at WHERE next_allowed_at<=?').bind(lookup,now+60,now).run();
 if(cooldown.meta.changes!==1)return fail('rate_limited',429);
 const id=crypto.randomUUID(),code=randomCode(),codeDigest=await hmac(env.SHARING_AUTH_KEY!,'publisher-otp',`${id}:${code}`),encrypted=await encryptEmail(env,email,lookup);
 await db.batch([
  db.prepare("UPDATE login_challenges SET delivery_state='failed' WHERE email_lookup=? AND consumed_at IS NULL").bind(lookup),
  db.prepare("INSERT INTO login_challenges(id,email_lookup,email_ciphertext,code_hmac,key_version,created_at,expires_at,delivery_state,request_key) VALUES(?,?,?,?,1,?,?,'pending',?)").bind(id,lookup,encrypted,codeDigest,now,now+600,id),
 ]);
 const deliver=async()=>{
  let sent=false;
  try{if(await eligible(env,lookup,now)){
   const day=new Date(now*1000).toISOString().slice(0,10),maximum=Number(env.SHARING_DAILY_EMAILS);
   const budget=await db.prepare("INSERT INTO daily_budgets(day,kind,maximum,used) VALUES(?,'emails',?,1) ON CONFLICT(day,kind) DO UPDATE SET used=used+1,maximum=excluded.maximum WHERE used+reserved+1<=excluded.maximum").bind(day,maximum).run();
   if(budget.meta.changes===1){await(deps.mail??new ResendMailSender({apiKey:env.RESEND_API_KEY!,from:env.MAIL_FROM!})).sendCode({to:email,code,idempotencyKey:`publisher-code-${id}`});sent=true;}
  }}catch{/* Failed delivery never enables code redemption or exposes provider details. */}
  await db.prepare("UPDATE login_challenges SET delivery_state=? WHERE id=? AND delivery_state='pending'").bind(sent?'sent':'failed',id).run();
 };
 // Production responds before invitation lookup/delivery, avoiding an email-existence timing oracle.
 if(deps.defer)deps.defer(deliver());else await deliver();
 return {status:202,body:{...neutral,challengeId:id,expiresIn:600,retryAfter:60}};
}
async function verify(request:Request,env:SharingEnv,deps:AuthDependencies){
 if(!publisherAuthReady(env))return fail('configuration_required',503);
 const {challengeId,code}=await jsonBody(request,['challengeId','code']);if(typeof challengeId!=='string'||!/^[a-f0-9-]{36}$/.test(challengeId)||typeof code!=='string'||!/^\d{6}$/.test(code))return fail('invalid_body',400);
 const now=time(deps),db=configured(env);await rateLimit(env,'verify-ip',await ipDigest(request,env),now,300,60);
 const row=await db.prepare('SELECT * FROM login_challenges WHERE id=?').bind(challengeId).first<{email_lookup:string;email_ciphertext:string;code_hmac:string;attempts:number;expires_at:number;consumed_at:number|null;delivery_state:string}>();
 if(!row||row.expires_at<=now||row.consumed_at!==null||row.attempts>=5||row.delivery_state!=='sent')return fail('auth_failed',401);
 if(!await verifyHmac(env.SHARING_AUTH_KEY!,'publisher-otp',`${challengeId}:${code}`,row.code_hmac)){
  await db.prepare('UPDATE login_challenges SET attempts=attempts+1 WHERE id=? AND attempts<5 AND consumed_at IS NULL AND expires_at>?').bind(challengeId,now).run();return fail('auth_failed',401);
 }
 const token=randomToken(),tokenDigest=await hmac(env.SHARING_AUTH_KEY!,'publisher-session',token),csrf=await hmac(env.SHARING_AUTH_KEY!,'publisher-csrf',token),csrfDigest=await hmac(env.SHARING_AUTH_KEY!,'publisher-csrf-digest',csrf),id=crypto.randomUUID();
 try{
  await db.batch([
   db.prepare('INSERT INTO challenge_redemptions(challenge_id,session_digest,created_at) VALUES(?,?,?)').bind(challengeId,tokenDigest,now),
   db.prepare("INSERT INTO publishers(id,display_name,created_at,updated_at) SELECT ?,'听歌的人',?,? WHERE NOT EXISTS(SELECT 1 FROM publisher_identities WHERE email_lookup=?)").bind(id,now,now,row.email_lookup),
   db.prepare('INSERT INTO publisher_identities(publisher_id,email_lookup,email_ciphertext,key_version,verified_at) SELECT ?,?,?,1,? WHERE NOT EXISTS(SELECT 1 FROM publisher_identities WHERE email_lookup=?)').bind(id,row.email_lookup,row.email_ciphertext,now,row.email_lookup),
   db.prepare('INSERT INTO publisher_sessions(token_digest,publisher_id,csrf_digest,created_at,expires_at) SELECT ?,publisher_id,?,?,? FROM publisher_identities WHERE email_lookup=?').bind(tokenDigest,csrfDigest,now,now+604800,row.email_lookup),
  ]);
 }catch(error){if(/auth_failed|UNIQUE constraint failed: challenge_redemptions/i.test(String(error)))return fail('auth_failed',401);throw error;}
 const session=await requirePublisher(new Request(request.url,{headers:{Cookie:`${cookieName}=${token}`}}),env,{...deps,capability:'manage'});
 return {body:{publisher:publicSession(session),csrfToken:csrf},cookie:cookie(token)};
}
function publicSession(session:Awaited<ReturnType<typeof requirePublisher>>){return {id:session.id,displayName:session.displayName,role:session.role,canPublish:session.canPublish};}
export async function requirePublisher(request:Request,env:SharingEnv,options:AuthDependencies&{capability?:'manage'|'publish'|'review'}={}){
 const db=configured(env),now=time(options);const cookies=(request.headers.get('cookie')??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(cookieName+'='));
 if(cookies.length!==1)return fail('authentication_required',401);const token=cookies[0].slice(cookieName.length+1);if(!/^[A-Za-z0-9_-]{43}$/.test(token))return fail('authentication_required',401);
 const digest=await hmac(env.SHARING_AUTH_KEY!,'publisher-session',token);
 const row=await db.prepare("SELECT p.id,p.display_name AS displayName,p.role,p.status,s.csrf_digest AS csrfDigest,v.state AS inviteState,v.expires_at AS inviteExpires FROM publisher_sessions s JOIN publishers p ON p.id=s.publisher_id JOIN publisher_identities i ON i.publisher_id=p.id LEFT JOIN publisher_invites v ON v.email_lookup=i.email_lookup WHERE s.token_digest=? AND s.revoked_at IS NULL AND s.expires_at>? AND p.status!='deleted'").bind(digest,now).first<SessionRow>();
 if(!row)return fail('authentication_required',401);
 const canPublish=row.status==='active'&&row.inviteState==='active'&&(row.inviteExpires===null||row.inviteExpires>now);
 if((options.capability??'publish')==='publish'&&!canPublish)return fail('publishing_not_allowed',403);
 if(options.capability==='review'&&(row.status!=='active'||!['reviewer','admin'].includes(row.role)))return fail('review_not_allowed',403);
 return {...row,canPublish,tokenDigest:digest,csrfToken:await hmac(env.SHARING_AUTH_KEY!,'publisher-csrf',token)};
}
export async function requirePublisherMutation(request:Request,env:SharingEnv,options:AuthDependencies&{capability?:'manage'|'publish'|'review'}={}){
 origin(request,env);const publisher=await requirePublisher(request,env,options);
 if(!await verifyHmac(env.SHARING_AUTH_KEY!,'publisher-csrf-digest',request.headers.get('X-NextTime-CSRF')??'',publisher.csrfDigest))return fail('csrf_rejected',403);
 if(request.headers.get('X-NextTime-Publisher')!==publisher.id)return fail('account_changed',409);return publisher;
}
export async function handlePublisher(request:Request,env:SharingEnv,deps:AuthDependencies={}):Promise<{body:unknown;status?:number;cookie?:string}|null>{
 const path=new URL(request.url).pathname;if(!path.startsWith('/api/publisher/'))return null;
 const methods:Record<string,string>={'/api/publisher/auth/challenges':'POST','/api/publisher/auth/verify':'POST','/api/publisher/session':'GET','/api/publisher/logout':'POST','/api/publisher/profile':'PATCH'};
 const method=methods[path];if(!method)return fail('not_found',404);if(request.method!==method)return fail('method_not_allowed',405);if(method!=='GET')origin(request,env);
 if(path.endsWith('/auth/challenges'))return challenge(request,env,deps);
 if(path.endsWith('/auth/verify'))return verify(request,env,deps);
 if(path.endsWith('/session')){const current=await requirePublisher(request,env,{...deps,capability:'manage'});return {body:{publisher:publicSession(current),csrfToken:current.csrfToken}};}
 const current=await requirePublisherMutation(request,env,{...deps,capability:'manage'});
 if(path.endsWith('/logout')){await jsonBody(request,[]);await env.SHARING_DB!.prepare('UPDATE publisher_sessions SET revoked_at=? WHERE token_digest=?').bind(time(deps),current.tokenDigest).run();return {body:{ok:true},cookie:cookie('',0)};}
 const {displayName}=await jsonBody(request,['displayName']);if(typeof displayName!=='string'||!displayName.trim()||displayName.trim().length>60||/[\u0000-\u001f\u007f]/.test(displayName))return fail('invalid_body',400);
 await env.SHARING_DB!.prepare('UPDATE publishers SET display_name=?,updated_at=? WHERE id=?').bind(displayName.trim(),time(deps),current.id).run();return {body:{publisher:{...publicSession(current),displayName:displayName.trim()}}};
}
