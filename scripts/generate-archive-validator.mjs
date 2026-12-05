// Generate an offline validator from the checked-out fddm source. No dataset is bundled.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const pwaRoot=fileURLToPath(new URL('../',import.meta.url));
const root=path.dirname(pwaRoot.replace(/\/$/,'')), lib=path.join(root,'fddm/scripts/lib');
const require=createRequire(path.join(root,'fddm/package.json'));
const pwaRequire=createRequire(new URL('../package.json',import.meta.url));
const Ajv=require('ajv/dist/2020.js'),formats=require('ajv-formats'),standalone=require('ajv/dist/standalone/index.js');
const ajv=new Ajv({strict:false,allErrors:true,code:{source:true,esm:true}});formats(ajv);
const names=fs.readdirSync(path.join(root,'fddm/schemas'),{recursive:true}).filter(n=>n.endsWith('.schema.json')).sort();
const schemas=names.map(n=>JSON.parse(fs.readFileSync(path.join(root,'fddm/schemas',n),'utf8')));
for(const schema of schemas)ajv.addSchema(schema);
const mapping=Object.fromEntries(schemas.map((s,i)=>['schema'+i,s.$id]));
let generated=standalone(ajv,mapping);
const stub=`import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
function unavailable(){throw Error('Filesystem unavailable in browser');}
export const readFileSync=unavailable,readdirSync=unavailable,lstatSync=unavailable,mkdirSync=unavailable,writeFileSync=unavailable,
openSync=unavailable,closeSync=unavailable,readSync=unavailable,writeSync=unavailable,fstatSync=unavailable,mkdtempSync=unavailable,
renameSync=unavailable,linkSync=unavailable,rmSync=unavailable,fsyncSync=unavailable,existsSync=unavailable,
resolve=unavailable,join=unavailable,dirname=unavailable,basename=unavailable,relative=unavailable,constants={};
export const randomUUID=()=>crypto.randomUUID();
export function createHash(){const digest=sha256.create();return {update(input){digest.update(typeof input==='string'?new TextEncoder().encode(input):input);return this;},digest(){return bytesToHex(digest.digest());}};}`;
await pwaRequire('esbuild').build({stdin:{resolveDir:lib,contents:`
export {validateManifest} from './nexttime-package.mjs';
export {parseJson} from './json.mjs';
export {hash,jcs} from './catalog.mjs';
export {expectedEntries,partitionScope,partitionHashes,LIMITS} from './nexttime-partitions.mjs';
export {collectMediaFiles,verifyMediaBytes} from './media.mjs';`},bundle:true,platform:'browser',format:'esm',target:'es2022',minify:true,
 outfile:path.join(pwaRoot,'src/memories/archive/vendor/validator.js'),
 banner:{js:`// Generated from solar-42/fddm ${execFileSync('git',['-C',path.join(root,'fddm'),'rev-parse','HEAD'],{encoding:'utf8'}).trim()}. Apache-2.0. Run scripts/generate-archive-validator.mjs.`},
 plugins:[{name:'offline',setup(build){
 build.onResolve({filter:/^archive-schemas$/},()=>({path:'schemas',namespace:'static'}));
 build.onLoad({filter:/.*/,namespace:'static'},()=>({contents:generated,resolveDir:path.join(root,'fddm')}));
 build.onResolve({filter:/^node:/},args=>({path:args.path,namespace:'bridge'}));
 build.onLoad({filter:/.*/,namespace:'bridge'},()=>({contents:stub,resolveDir:pwaRoot}));
 build.onLoad({filter:/\/scripts\/lib\/(catalog|nexttime-package|json)\.mjs$/},args=>{
 let source=fs.readFileSync(args.path,'utf8');
 if(args.path.endsWith('/catalog.mjs')) {
 source=source.replace(/^import Ajv.*$/m,'').replace(/^import addFormats.*$/m,'');
 const start=source.indexOf('const ajv='),end=source.indexOf('export function loadRecords');
 if(start<0||end<start)throw Error('Catalog validator layout changed');
 source=source.slice(0,start)+`import * as schemas from 'archive-schemas';
 const validators={${schemas.map((s,i)=>JSON.stringify(s.$id)+':schemas.schema'+i).join(',')}};
 export function validateSchema(value,id=\`urn:fddm:schema:v\${value?.schemaVersion}:record\`){
 const check=validators[id];if(!check||!check(value))throw Error('NextTime schema validation failed: '+id+' '+JSON.stringify(check?.errors).slice(0,500));
 }\n`+source.slice(end);
 } else if(args.path.endsWith('/nexttime-package.mjs')) source=source.replace('function validateManifest(m)','export function validateManifest(m)');
 else source=source.replace('Buffer.byteLength(input)',"(typeof input==='string'?new TextEncoder().encode(input).length:input.byteLength)");
 return {contents:source,resolveDir:lib};
 });
 }}]});
console.log('Generated static NextTime validator, without runtime eval or public data.');
