import type { Channel, FileDescriptor, PublicRecord, ReleaseManifest } from './types';
import { parseJson } from './vendor/json.js';
import { hash, jcs, stateHash, validateRecords, validateSchema } from './vendor/validation.js';
import { collectMediaFiles } from './vendor/media.js';
export { hash, stateHash };
export const limits = { channel:16*1024, manifest:256*1024, compressed:32*1024*1024, raw:64*1024*1024, records:100000 };
export async function readBounded(body: ReadableStream<Uint8Array> | null, max:number, signal?:AbortSignal, onBytes?:(received:number)=>void): Promise<Uint8Array> {
  if(!body)throw Error('资料文件为空。');
  const reader=body.getReader();const chunks:Uint8Array[]=[];let size=0;
  const abort=()=>{void reader.cancel().catch(()=>{});}; signal?.addEventListener('abort',abort,{once:true});
  try {
    while(true){signal?.throwIfAborted();const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('资料文件超过大小限制。');chunks.push(value);onBytes?.(size);}
    signal?.throwIfAborted();const out=new Uint8Array(size);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return out;
  } finally {signal?.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function parseDocument(bytes:Uint8Array,max:number): unknown {
  const wellFormed=(s:string)=>new TextDecoder().decode(new TextEncoder().encode(s))===s;
  const value=parseJson(bytes,{maxBytes:max,maxDepth:32});
  const walk=(item:unknown):void=>{
    if(typeof item==='string' && !wellFormed(item))throw Error('资料含无效 Unicode。');
    if(typeof item==='number' && (!Number.isFinite(item)||(Number.isInteger(item)&&!Number.isSafeInteger(item))))throw Error('资料含无效数值。');
    if(item && typeof item==='object')for(const [key,v] of Object.entries(item)){if(!wellFormed(key))throw Error('资料含无效字段。');walk(v);}
  };walk(value);return value;
}
export function readChannel(bytes:Uint8Array):Channel {
  const c=parseDocument(bytes,limits.channel) as Channel;
  if(c?.protocolVersion!==3)throw Error('此公共资料协议需要更新版本的 NextTime，请先升级应用。');validateSchema(c,true);
  if(c.documentType!=='channel'||c.manifest.path!==`releases/${c.releaseVersion}/manifest.json`||c.manifest.bytes>limits.manifest)throw Error('发行频道不合法。');return c;
}
export function verifyBytes(bytes:Uint8Array,file:FileDescriptor){if(bytes.length!==file.bytes||hash(bytes)!==file.sha256)throw Error('资料文件完整性校验失败，请重试。');}
export function readManifest(bytes:Uint8Array,c:Channel):ReleaseManifest {
  verifyBytes(bytes,c.manifest);const m=parseDocument(bytes,limits.manifest) as ReleaseManifest;validateSchema(m,true);
  const prefix=`releases/${c.releaseVersion}/`;
  if(m.documentType!=='manifest'||m.releaseVersion!==c.releaseVersion||m.protocolVersion!==c.protocolVersion||m.datasetId!==c.datasetId||
    m.snapshot.path!==prefix+'snapshot.ndjson.gz'||m.publicPackage.path!==prefix+'fddm-public.nexttime'||m.publicPackage.recordSetSha256!==m.stateSha256||
    m.recordCount>limits.records||m.activeRecordCount>m.recordCount||m.previousReleaseVersion!==null&&m.previousReleaseVersion>=m.releaseVersion||
    new Set(m.deltas.map(d=>d.fromVersion)).size!==m.deltas.length)throw Error('发行清单不一致。');
  for(const d of m.deltas)if(d.fromVersion>=m.releaseVersion||d.file.path!==prefix+`delta-from-${d.fromVersion}.ndjson.gz`||d.changedRecordCount>limits.records)throw Error('增量清单不合法。');
  for(const f of [m.snapshot,...m.deltas.map(d=>d.file)])if(f.bytes>limits.compressed||!f.uncompressedBytes||f.uncompressedBytes>limits.raw)throw Error('发行包超过当前支持的大小。');
  return m;
}
export async function unpack(bytes:Uint8Array,file:FileDescriptor,signal?:AbortSignal):Promise<PublicRecord[]> {
  verifyBytes(bytes,file);if(typeof DecompressionStream==='undefined')throw Error('请升级浏览器以读取压缩资料。');
  const stream=new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  const raw=await readBounded(stream,Math.min(file.uncompressedBytes??0,limits.raw),signal);
  if(raw.length!==file.uncompressedBytes||raw.at(-1)!==10)throw Error('资料解压长度不一致。');
  const lines=new TextDecoder('utf-8',{fatal:true}).decode(raw).slice(0,-1).split('\n');
  if(lines.length>limits.records)throw Error('资料记录过多。');
  const rows:PublicRecord[]=[];let prior='';
  for(const line of lines){const r=parseDocument(new TextEncoder().encode(line),1024*1024) as PublicRecord;validateSchema(r);
    if(r.id<=prior||jcs(r)!==line)throw Error('资料记录重复、顺序或规范格式错误。');prior=r.id;rows.push(r);}
  return rows;
}
export function verifyState(rows:PublicRecord[],m:ReleaseManifest,previous?:PublicRecord[]) {
  if(rows.length!==m.recordCount||rows.filter(r=>r.kind!=='tombstone').length!==m.activeRecordCount||
    rows.reduce((max,r)=>Math.max(max,r.schemaVersion),0)!==m.recordSchemaVersion||stateHash(rows)!==m.stateSha256)throw Error('公共资料状态摘要不一致。');
  validateRecords(rows,{previousRecords:previous,allowLaterNewRevision:true});
  const media=collectMediaFiles(rows);
  if(media.length!==m.media.fileCount||media.reduce((n,f)=>n+f.bytes,0)!==m.media.totalBytes)throw Error('公共图片清单不一致。');
}
