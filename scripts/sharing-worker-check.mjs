// Isolated local D1/R2 only. No remote flags, credentials, production bindings or real content.
import {build} from 'esbuild';
import {mkdtemp,writeFile,readdir,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import assert from 'node:assert/strict';
const temp=await mkdtemp(join(tmpdir(),'nexttime-sharing-worker-'));const state=join(temp,'state');
const wrangler=resolve('node_modules/wrangler/bin/wrangler.js');const config=join(temp,'wrangler.json');
const childEnv={...process.env,WRANGLER_SEND_METRICS:'false',CLOUDFLARE_API_TOKEN:'',CLOUDFLARE_API_KEY:'',CLOUDFLARE_EMAIL:'',XDG_CONFIG_HOME:temp,XDG_CACHE_HOME:temp};
await writeFile(config,JSON.stringify({name:'nexttime-sharing-local-test',main:'worker.mjs',compatibility_date:'2026-12-01',workers_dev:false,d1_databases:[{binding:'SHARING_DB',database_name:'sharing-test',database_id:'00000000-0000-0000-0000-000000000001'}],r2_buckets:[{binding:'SHARING_MEDIA',bucket_name:'sharing-test-private'}]}));
await build({stdin:{resolveDir:process.cwd(),contents:`
import app from './server/index.ts';import {SharingRepository} from './server/sharing/repository.ts';
import {handleSharing} from './server/sharing/router.ts';import {emailLookup} from './server/sharing/crypto.ts';
const testMail=[];const authEnv=env=>({...env,APP_ORIGIN:'https://nexttime.test',SHARING_AUTH_KEY:'local-auth-only-'.repeat(4),SHARING_EMAIL_KEY:'local-email-only-'.repeat(4),SHARING_PUBLISHER_AUTH_ENABLED:'true',SHARING_DAILY_EMAILS:'10',RESEND_API_KEY:'local-test-adapter',MAIL_FROM:'login@nexttime.test'});
export default {async fetch(request,env){const path=new URL(request.url).pathname;const db=env.SHARING_DB;
 if(path==='/test/invite'){const e=authEnv(env);await db.prepare('INSERT INTO publisher_invites(id,email_lookup,created_at) VALUES(?,?,?)').bind(crypto.randomUUID(),await emailLookup(e,'local@example.test'),Math.floor(Date.now()/1000)).run();return Response.json({ok:true});}
 if(path==='/test/inbox')return Response.json(testMail);
 if(path.startsWith('/api/publisher/'))return handleSharing(request,authEnv(env),{mail:{async sendCode(input){testMail.push(input);}}});
 if(path==='/test/seed'){await db.batch([db.prepare("INSERT INTO publishers(id,display_name,created_at,updated_at) VALUES('a','A',0,0),('b','B',0,0)"),db.prepare("INSERT INTO quota_accounts(id,limit_bytes) VALUES('site',100),('publisher:a',90),('publisher:b',90)")]);return Response.json({ok:true});}
 if(path==='/test/reserve'){return Response.json({ok:await new SharingRepository(db).reserve(await request.json())});}
 if(path==='/test/state'){return Response.json(await db.prepare('SELECT * FROM quota_accounts ORDER BY id').all());}
 if(path==='/test/rollback'){try{await db.batch([db.prepare("INSERT INTO quota_ledger(id,owner_id,idempotency_key,reserved_bytes,created_at) VALUES('rollback','b','rollback',10,0)"),db.prepare("INSERT INTO shares(id,owner_id,state,updated_at) VALUES('invalid','absent','draft',0)")]);return Response.json({rolledBack:false});}catch{return Response.json({rolledBack:!(await db.prepare("SELECT id FROM quota_ledger WHERE id='rollback'").first())});}}
 if(path==='/test/r2'){await env.SHARING_MEDIA.put('synthetic/part','synthetic bytes');const stored=await env.SHARING_MEDIA.get('synthetic/part');const text=await stored.text();await env.SHARING_MEDIA.delete('synthetic/part');return Response.json({text,removed:!(await env.SHARING_MEDIA.get('synthetic/part'))});}
 return app.fetch(request,env);
 }};`},bundle:true,format:'esm',platform:'browser',outfile:join(temp,'worker.mjs')});
const execute=promisify(execFile);
// Applying each idempotent migration twice also verifies the D1 SQL parser and trigger support.
for(let pass=0;pass<2;pass++)for(const name of (await readdir('sharing-migrations')).filter(n=>n.endsWith('.sql')).sort())await execute(process.execPath,[wrangler,'d1','execute','sharing-test','--local','--config',config,'--persist-to',state,'--file',resolve('sharing-migrations',name)],{env:childEnv,cwd:temp,timeout:60000});
const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const child=spawn(process.execPath,[wrangler,'dev','--local','--config',config,'--persist-to',state,'--ip','127.0.0.1','--port',String(port),'--log-level','error'],{cwd:temp,env:childEnv,stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);
const url=`http://127.0.0.1:${port}`;const request=async(path,body)=>{const r=await fetch(url+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});assert.equal(r.status,200);return r.json();};
try{
 let ready=false;for(let n=0;n<120;n++){if(child.exitCode!==null)throw Error('Local worker exited: '+logs);try{await request('/api/sharing/config');ready=true;break;}catch{await new Promise(r=>setTimeout(r,250));}}
 assert.ok(ready,'Local worker did not start: '+logs);const capabilities=await request('/api/sharing/config');assert.equal(capabilities.uploadsEnabled,false);assert.equal(capabilities.storageReady,true);
 await request('/test/seed');const results=await Promise.all([request('/test/reserve',{ownerId:'a',uploadId:'u1',bytes:60,idempotencyKey:'one'}),request('/test/reserve',{ownerId:'b',uploadId:'u2',bytes:60,idempotencyKey:'two'})]);assert.equal(results.filter(r=>r.ok).length,1);
 assert.equal((await request('/test/state')).results.find(r=>r.id==='site').reserved_bytes,60);
 assert.equal((await request('/test/rollback')).rolledBack,true);assert.equal((await request('/test/state')).results.find(r=>r.id==='site').reserved_bytes,60);
 const winner=results[0].ok?{ownerId:'a',uploadId:'u1',idempotencyKey:'one'}:{ownerId:'b',uploadId:'u2',idempotencyKey:'two'};assert.equal((await request('/test/reserve',{...winner,bytes:60})).ok,true);assert.equal((await request('/test/state')).results.find(r=>r.id==='site').reserved_bytes,60);
 assert.deepEqual(await request('/test/r2'),{text:'synthetic bytes',removed:true});
 const roleCommand=id=>execute(process.execPath,[resolve('scripts/sharing-operator.mjs'),'role','--publisher',id,'--role','reviewer','--config',config,'--state',state,'--apply'],{cwd:temp,env:childEnv,timeout:60000});
 await request('/test/invite');const postAuth=(path,body,headers={})=>fetch(url+path,{method:'POST',headers:{Origin:'https://nexttime.test','Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 const challenge=await(await postAuth('/api/publisher/auth/challenges',{email:'local@example.test'})).json();const mail=await request('/test/inbox');assert.equal(mail.length,1);
 const verified=await Promise.all([postAuth('/api/publisher/auth/verify',{challengeId:challenge.challengeId,code:mail[0].code}),postAuth('/api/publisher/auth/verify',{challengeId:challenge.challengeId,code:mail[0].code})]);assert.deepEqual(verified.map(r=>r.status).sort(),[200,401]);const success=verified.find(r=>r.status===200);const cookie=success.headers.get('set-cookie').split(';')[0];const identity=await success.json();assert.equal(identity.publisher.canPublish,true);
 await roleCommand(identity.publisher.id);assert.equal((await(await fetch(url+'/api/publisher/session',{headers:{Cookie:cookie}})).json()).publisher.role,'reviewer');
 const logout=await postAuth('/api/publisher/logout',{}, {Cookie:cookie,'X-NextTime-CSRF':identity.csrfToken,'X-NextTime-Publisher':identity.publisher.id});assert.equal(logout.status,200);assert.equal((await fetch(url+'/api/publisher/session',{headers:{Cookie:cookie}})).status,401);
 const report={operatorRole:'pass',identityRace:'pass',logout:'pass',migrations:'twice',concurrentQuota:'pass',batchRollback:'pass',idempotency:'pass',privateR2:'local pass',uploadsEnabled:false,remoteRequests:false};await mkdir('artifacts/public-sharing/service',{recursive:true});await writeFile('artifacts/public-sharing/service/worker-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,3000))]);if(child.exitCode===null)child.kill('SIGKILL');}
