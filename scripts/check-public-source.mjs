// Inspect the Git index, never print sensitive values. This complements review, not a full historical audit.
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from './config.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const git=(args)=>execFileSync('git',args,{cwd:root,maxBuffer:32*1024*1024});
const files=git(['ls-files','-z']).toString().split('\0').filter(Boolean);
if(!files.length)throw Error('No indexed source files to inspect.');
const secrets=new Set();
function collect(value,key=''){
 if(typeof value==='string'&&/(?:TOKEN|SECRET|PRIVATE.?KEY|(?:^|_)KEY$|API.?KEY|SECURITY.?CODE|ACCOUNT.?ID|DATABASE.?ID|account_id|database_id)/i.test(key)&&value.length>=12&&!/^0+$/.test(value.replaceAll('-','')))secrets.add(value);
 else if(value&&typeof value==='object')for(const [k,v]of Object.entries(value))collect(v,k);
}
for(const dir of [root,resolve(root,'.local')]){
 if(!existsSync(dir))continue;
 for(const name of readdirSync(dir)){
  if(dir===root&&!/^(\.env(?:\.local)?|\.dev\.vars)$/.test(name))continue;
  if(!/^(\.env(?:\.local)?|\.dev\.vars)$|\.(env|json|jsonc)$/.test(name)||name.endsWith('.example'))continue;
  const path=resolve(dir,name);let raw;try{raw=readFileSync(path,'utf8');}catch{continue;}
  if(!name.includes('package')&&!name.startsWith('tsconfig'))collect(parseEnv(raw));
  try{collect(JSON.parse(raw));}catch{}
 }
}
const patterns=[
 ['private-key',/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s+[A-Za-z0-9+/=\s]{80,}-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
 ['github-token',/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
 ['jwt',/\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}\b/],
 ['machine-path',/\/Users\/[A-Za-z][^/\s]*\//],
];
const failures=[];
for(const name of files){
 if(/(^|\/)(?:\.local|\.wrangler|node_modules|dist|artifacts|test-results|playwright-report)(\/|$)|\.(?:nexttime|xlsx|xls|p8|pem|key|log)$|(^|\/)myinfo\.md$/.test(name)||(/(^|\/)\.(?:env|dev\.vars)/.test(name)&&!name.endsWith('.example')))failures.push(`${name}: private path`);
 const mode=git(['ls-files','-s','--',name]).toString().split(' ')[0];
 if(mode==='120000')failures.push(`${name}: symbolic link`);
 const data=git(['show',':'+name]);
 const text=data.toString('utf8');
 for(const [label,re]of patterns)if(re.test(text))failures.push(`${name}: ${label}`);
 for(const value of secrets)if(data.includes(Buffer.from(value))){failures.push(`${name}: configured credential`);break;}
}
if(failures.length){console.error([...new Set(failures)].join('\n'));process.exitCode=1;}
else console.log(`Checked ${files.length} indexed files: excluded paths, credential patterns, and ${secrets.size} local configured values.`);
