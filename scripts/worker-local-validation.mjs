import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

await mkdir('.local', { recursive: true });
const state = await mkdtemp(resolve('.local/cf-worker-smoke-'));
const logger = `${state}/wrangler.log`;
const env = { ...process.env, XDG_CONFIG_HOME:state, WRANGLER_LOG_PATH:logger,
  WRANGLER_SEND_METRICS:'false', CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false' };
const port = 8793;
const origin = `https://localhost:${port}`;
const cli = './node_modules/.bin/wrangler';
const config = ['-c','wrangler.local.jsonc'];
const database = 'nexttime-validation-local';
const tokens = [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')];
const tokenHash = value => createHash('sha256').update(value).digest('base64url');
const run = args => {
  const result = spawnSync(cli, args, { env, encoding:'utf8', timeout:30000 });
  if(result.status !== 0) throw Error(`Local Wrangler command failed; see ${logger}`, {cause:result.error});
};
const call = (path, { method='GET', token, body, from=origin, expectedUser, contentType='application/json' } = {}) =>
  new Promise((resolve,reject)=>{
    const req=request(origin+path, { method,rejectUnauthorized:false,timeout:3000,headers:{
      Origin:from, ...(token?{Cookie:`__Host-nt_session=${token}`} : {}),
      ...(expectedUser?{'X-NextTime-Probe-User':expectedUser}:{}),
      ...(body ? {'Content-Type':contentType,'Content-Length':Buffer.byteLength(body)} : {}),
    }}, res=>{
      let raw='';res.setEncoding('utf8');res.on('data', chunk=>raw+=chunk);
      res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:()=>JSON.parse(raw)}));
    });
    req.on('error',reject);req.on('timeout',()=>req.destroy(Error('Local HTTP timeout')));req.end(body);
  });

run(['d1','migrations','apply',database,...config,'--local','--persist-to',state]);
const sql = `${state}/fixture.sql`;
const now = Math.floor(Date.now()/1000);
await writeFile(sql, `INSERT INTO auth_users(id,apple_subject,created_at) VALUES ('synthetic-a','synthetic-sub-a',${now}),('synthetic-b','synthetic-sub-b',${now});\n`+
  `INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES ('${tokenHash(tokens[0])}','synthetic-a',${now+3600}),('${tokenHash(tokens[1])}','synthetic-b',${now+3600});\n`);
run(['d1','execute',database,...config,'--local','--persist-to',state,'--file',sql]);
const fixtureEnv = `${state}/synthetic.env`;
await writeFile(fixtureEnv,'APPLE_CLIENT_ID=com.example.synthetic\nAPPLE_TEAM_ID=SYNTHETIC\nAPPLE_KEY_ID=SYNTHETIC\nAPPLE_PRIVATE_KEY=synthetic-not-a-key\n');
const worker = spawn(cli,['dev',...config,'--env-file',fixtureEnv,'--port',String(port),'--local-protocol','https',
  '--persist-to',state,'--var',`APP_ORIGIN:${origin}`], { env:{...env,CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'true'},stdio:'ignore' });
const exited = new Promise(resolve=>{worker.once('exit',resolve);worker.once('error',resolve);});

try {
  let health;
  for(let i=0;i<40;i++){
    health=await call('/api/status').catch(()=>undefined);
    if(health?.status===200)break;
    if(worker.exitCode!==null)break;
    await delay(250);
  }
  assert.equal(health?.status,200,`Local Wrangler did not start; see ${logger}`);
  assert.deepEqual(health.body(),{authConfigured:true,database:true,mediaStorage:false});
  assert.equal((await call('/')).status,200);
  const unknown=await call('/api/does-not-exist');
  assert.equal(unknown.status,404);assert.equal(unknown.headers['cache-control'],'no-store');
  assert.equal((await call('/api/probe/text')).status,401);
  const [a,b] = tokens;
  assert.equal((await call('/api/session',{token:a})).body().user.userId,'synthetic-a');
  assert.equal((await call('/api/session',{token:b})).body().user.userId,'synthetic-b');
  const start = await call('/api/auth/start',{method:'POST'});
  assert.equal(start.status,303);
  const authorize=new URL(start.headers.location);
  assert.equal(authorize.origin,'https://appleid.apple.com');
  assert.equal(authorize.searchParams.get('redirect_uri'),`${origin}/api/auth/callback`);
  assert.equal(authorize.searchParams.get('response_mode'),'form_post');
  assert.match(start.headers['set-cookie'][0],/Secure; HttpOnly; SameSite=None/);
  const userFor=token=>token===a?'synthetic-a':'synthetic-b';
  const get=(token,expectedUser=userFor(token))=>call('/api/probe/text',{token,expectedUser});
  const put=(token,text,baseRevision,from,expectedUser=userFor(token))=>call('/api/probe/text',{method:'PUT',token,body:JSON.stringify({text,baseRevision}),from,expectedUser});
  assert.equal((await put(a,'rejected',0,'https://example.invalid')).status,403);
  const first=await put(a,'合成修订一 🎵',0);
  assert.equal(first.status,200);assert.deepEqual(first.body(),{text:'合成修订一 🎵',revision:1});
  assert.deepEqual((await get(b)).body(),{text:'',revision:0});
  assert.equal((await put(b,'stale tab a',0,origin,'synthetic-a')).status,409);
  assert.equal((await get(b,'synthetic-a')).body().error,'account_changed');
  const races=await Promise.all([put(a,'first contender',1),put(a,'second contender',1)]);
  assert.deepEqual(races.map(res=>res.status).sort(),[200,409]);
  assert.deepEqual((await get(a)).body(),races.find(res=>res.status===200).body());
  assert.equal((await put(b,'independent b',0)).body().revision,1);
  assert.equal((await call('/api/logout',{method:'POST',token:a})).status,200);
  assert.equal((await get(a)).status,401);
  assert.equal((await get(b)).body().text,'independent b');
  const evidence={checkedAt:new Date().toISOString(),runtime:'Wrangler 4.169.0, local workerd and D1',migrations:'2 applied',
    checks:{assetsAndApiRouting:'pass',authStartRedirect:'pass',anonymousAndCrossOrigin:'pass',textAccountIsolation:'pass',
      staleTabAccountMismatch:'pass',concurrentRevisionConflict:'pass',logoutRevocation:'pass'},limitation:'Fake Apple configuration and locally seeded sessions; no Apple request, remote D1 or remote deployment.'};
  await mkdir('artifacts',{recursive:true});
  await writeFile('artifacts/cf-worker-local.json',JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify(evidence,null,2));
}finally{
  worker.kill();await exited;
}
