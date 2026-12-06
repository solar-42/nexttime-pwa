// Local-only identity administration. Review is the default; --apply is explicit.
import {build} from 'esbuild';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const args=process.argv.slice(2);const value=key=>{const index=args.indexOf(key);return index<0?undefined:args[index+1];};
if(args.includes('--help')){console.log('Local only: sharing-operator.mjs invite|revoke --config PATH --state PATH [--apply] (email JSON on stdin; SHARING_EMAIL_KEY in environment)\nLocal only: sharing-operator.mjs role --publisher UUID --role publisher|reviewer|admin --config PATH --state PATH [--apply]');process.exit(0);}
const action=args[0];if(!['invite','revoke','role'].includes(action)||args.includes('--remote'))throw Error('Only local invite, revoke and role operations are supported.');
const config=value('--config'),state=value('--state');if(!config||!state)throw Error('Explicit local --config and --state paths are required.');
let input;if(action==='role')input={action,publisherId:value('--publisher'),role:value('--role')};
else{let content='';for await(const chunk of process.stdin){content+=chunk;if(content.length>4096)throw Error('Input too large.');}const parsed=JSON.parse(content);if(Object.keys(parsed).length!==1||typeof parsed.email!=='string')throw Error('Expected an email object on stdin.');input={action,email:parsed.email};}
const temp=await mkdtemp(join(tmpdir(),'nexttime-sharing-operator-'));const root=fileURLToPath(new URL('../',import.meta.url));
try{
 await build({entryPoints:[join(root,'server/sharing/invitations.ts')],bundle:true,platform:'node',format:'esm',outfile:join(temp,'operator.mjs')});
 const {operatorPlan}=await import(pathToFileURL(join(temp,'operator.mjs')).href);const plan=await operatorPlan({SHARING_EMAIL_KEY:process.env.SHARING_EMAIL_KEY},input,Math.floor(Date.now()/1000));
 console.log(JSON.stringify({action,local:true,apply:args.includes('--apply'),target:action==='role'?input.publisherId:'email supplied privately',role:input.role??null}));
 if(args.includes('--apply')){
  const literal=v=>v===null?'NULL':typeof v==='number'?String(v):"'"+v.replaceAll("'","''")+"'";
  const sql=plan.map(p=>{let i=0;return p.sql.replace(/\?/g,()=>literal(p.values[i++]))+';';}).join('\n');await writeFile(join(temp,'operation.sql'),sql,{mode:0o600});
  const {stdout}=await promisify(execFile)(process.execPath,[join(root,'node_modules/wrangler/bin/wrangler.js'),'d1','execute','SHARING_DB','--local','--config',resolve(config),'--persist-to',resolve(state),'--file',join(temp,'operation.sql'),'--json'],{cwd:temp,env:{...process.env,WRANGLER_SEND_METRICS:'false'},timeout:60000});
  const result=JSON.parse(stdout);if(!Array.isArray(result)||result.some(r=>r.success===false))throw Error('Local operator command failed.');console.log('Local operation completed; audit recorded.');
 }
}finally{await rm(temp,{recursive:true,force:true});}
