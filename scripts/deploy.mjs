import {access} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {checkDist} from './artifact.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const config=resolve(root,'.local/wrangler.deploy.jsonc');
try{await access(config);}catch{throw Error('Create your own .local/wrangler.deploy.jsonc from wrangler.example.jsonc before deploying.');}
await checkDist(root);
const result=spawnSync(process.execPath,[resolve(root,'node_modules/wrangler/bin/wrangler.js'),'deploy','--config',config,...(process.argv.includes('--dry-run')?['--dry-run']:[])],{cwd:root,stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
