import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { validateManifest, parseJson, jcs, hash, expectedEntries, partitionScope, partitionHashes, LIMITS, collectMediaFiles, verifyMediaBytes } from './vendor/validator.js';

export interface TransferProgress { phase: string; completed: number; total: number }
export interface TransferOptions { signal?: AbortSignal; progress?: (progress: TransferProgress) => void }
export interface Archive { manifest: any; blobs: Record<string, Blob> }
const CHUNK = 1024 * 1024;
const key = (entry: {partition:string;sha256:string}) => `${entry.partition}/${entry.sha256}`;
const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
export async function digestBlob(blob: Blob, options: TransferOptions = {}, consume?: (chunk:Uint8Array)=>void, base = 0, total = blob.size) {
  const digest = sha256.create();
  for (let offset = 0; offset < blob.size; offset += CHUNK) {
    options.signal?.throwIfAborted();
    const chunk = await bytes(blob.slice(offset, offset + CHUNK));
    digest.update(chunk); consume?.(chunk);
    options.progress?.({phase:'正在校验媒体',completed:base + offset + chunk.length,total});
    // Yield between chunks so cancellation and progress paint on mobile browsers.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  options.signal?.throwIfAborted();
  return bytesToHex(digest.digest());
}
export async function encodeArchive(content:any, blobs:Record<string,Blob>, options:TransferOptions = {}) {
  options.signal?.throwIfAborted();
  const manifest = {format:'nexttime.package',containerVersion:2,contentSchemaVersion:3,
    packageId:crypto.randomUUID(),createdAt:new Date().toISOString(),generator:{name:'NextTime PWA',version:'0.15.0'},
    scope:partitionScope(content),partitionsSha256:partitionHashes(content),contentSha256:hash(jcs(content)),content,entries:expectedEntries(content)};
  validateManifest(manifest);
  const raw = new TextEncoder().encode(jcs(manifest));
  const total = 16 + raw.length + manifest.entries.reduce((n,e)=>n+e.bytes,0) + 32;
  if (raw.length > LIMITS.manifest || total > LIMITS.package) throw Error('文件超出 NextTime 格式容量限制。');
  const header = new Uint8Array(16); header.set(new TextEncoder().encode('NTIME002'));
  new DataView(header.buffer).setBigUint64(8,BigInt(raw.length));
  const digest = sha256.create(); digest.update(header); digest.update(raw);
  const parts: BlobPart[] = [header,raw]; let done = header.length + raw.length;
  for (const entry of manifest.entries) {
    const blob = blobs[key(entry)];
    if (!blob || blob.size !== entry.bytes) throw Error('缺少照片或视频，无法生成完整文件。');
    if (await digestBlob(blob,options,chunk=>digest.update(chunk),done,total) !== entry.sha256) throw Error('媒体校验失败。');
    parts.push(blob); done += blob.size;
  }
  options.signal?.throwIfAborted();
  parts.push(digest.digest());
  options.progress?.({phase:'文件已准备好',completed:total,total});
  return new Blob(parts,{type:'application/octet-stream'});
}
export async function decodeArchive(file:Blob, options:TransferOptions = {}):Promise<Archive> {
  options.signal?.throwIfAborted();
  if (file.size < 48 || file.size > LIMITS.package) throw Error('NextTime 文件长度不正确或超过 4 GiB。');
  const header = await bytes(file.slice(0,16));
  if (new TextDecoder().decode(header.slice(0,8)) !== 'NTIME002') throw Error('无法识别 NextTime 文件头。');
  const length = new DataView(header.buffer).getBigUint64(8);
  if (length < 2n || length > BigInt(LIMITS.manifest) || Number(length)+48 > file.size) throw Error('NextTime 文件清单长度不正确。');
  const raw = await bytes(file.slice(16,16+Number(length)));
  const manifest = parseJson(raw);
  if (manifest.contentSchemaVersion !== 3) throw Error('此文件使用旧版二进制格式，请在新版 NextTime 中重新导出。');
  if (jcs(manifest) !== new TextDecoder('utf-8',{fatal:true}).decode(raw)) throw Error('文件清单不是规范 JSON。');
  validateManifest(manifest);
  if (48+raw.length+manifest.entries.reduce((n:number,e:any)=>n+e.bytes,0) !== file.size) throw Error('文件不完整或包含多余字节。');
  const digest = sha256.create();digest.update(header);digest.update(raw);
  let offset = 16+raw.length; const blobs:Record<string,Blob> = {};
  const images = new Map(collectMediaFiles(manifest.content.public?.records ?? []).map((image:any)=>[image.sha256,image]));
  for (const entry of manifest.entries) {
    const blob=file.slice(offset,offset+entry.bytes,entry.mimeType);
    if(await digestBlob(blob,options,chunk=>digest.update(chunk),offset,file.size)!==entry.sha256) throw Error('照片或视频校验失败，文件可能已损坏。');
    if(entry.partition==='public') {
      if(blob.size>20*1024*1024) throw Error('公共图片超过容量限制。');
      verifyMediaBytes(images.get(entry.sha256),await bytes(blob));
    }
    blobs[key(entry)] = blob;offset+=entry.bytes;
  }
  if(bytesToHex(digest.digest())!==bytesToHex(await bytes(file.slice(offset)))) throw Error('文件完整性校验失败。');
  options.signal?.throwIfAborted();
  options.progress?.({phase:'校验完成',completed:file.size,total:file.size});
  return {manifest,blobs};
}
