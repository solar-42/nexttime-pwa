import type {MemoryStore} from '../memories/store';
import type {FileDescriptor, PublicRelease} from './types';
import {limits,readBounded,readChannel,readManifest,unpack,verifyState,stateHash} from './protocol';
import {legacyAliases,projectRelease} from './projection';
const active=new Set<string>();
const cooldown=new Map<string,number>();
class DownloadError extends Error {constructor(public status:number,message:string){super(message);}}
export async function updatePublicCatalog(store:MemoryStore,progress:(message:string,downloadFraction?:number)=>void,request:typeof fetch=fetch,signal?:AbortSignal) {
  if(typeof navigator !== 'undefined' && navigator.onLine === false)throw Error('当前离线，无法检查更新。本机资料已保留。');
  if(active.has(store.name))throw Error('资料更新正在进行。');
  if(Date.now()<(cooldown.get(store.name)??0))throw Error('请求过于频繁，请稍后重试。');
  active.add(store.name);
  try {
    signal?.throwIfAborted();const current=await store.readPublicRelease();let channelETag:string|undefined;
    async function get(path:string,max:number,onBytes?:(received:number)=>void):Promise<Uint8Array>{
      const timeout=AbortSignal.timeout(30000);const combined=signal?AbortSignal.any([signal,timeout]):timeout;
      const condition=path==='latest.json' ? current?.channelETag : undefined;
      const response=await request('/api/catalog/'+path,{headers:condition?{'If-None-Match':condition}:undefined,credentials:'omit',redirect:'error',cache:'no-cache',signal:combined});
      if(response.status===304&&condition&&current?.channel)return new TextEncoder().encode(JSON.stringify(current.channel));
      if(path==='latest.json')channelETag=response.headers.get('etag')??undefined;
      if(!response.ok){
        if(response.status===429){const value=response.headers.get('retry-after')??'';const seconds=/^\d+$/.test(value)?Number(value):Math.max(0,(Date.parse(value)-Date.now())/1000);
          cooldown.set(store.name,Date.now()+Math.max(60,Number.isFinite(seconds)?seconds:60)*1000);}
        throw new DownloadError(response.status,response.status===429?'资料来源请求频繁，请稍后重试。':`暂时无法下载公共资料（${response.status}），本机资料已保留。`);
      }
      return readBounded(response.body,max,combined,onBytes);
    }
    progress('正在检查公共资料发行版…');
    const c=readChannel(await get('latest.json',limits.channel));
    if(current && c.releaseVersion<current.releaseVersion)throw Error('来源返回了较旧版本，本机资料已保留。');
    if(current && c.releaseVersion===current.releaseVersion){
      if(c.manifest.sha256!==current.manifestSha256)throw Error('同一发行版本的内容发生变化，已停止更新。');
      progress(`已是最新资料 · r${current.releaseVersion}`);return {release:current,snapshot:await store.readCatalog(),changed:false};
    }
    const m=readManifest(await get(c.manifest.path,limits.manifest),c);
    if(typeof navigator !== 'undefined' && navigator.storage?.estimate){
      const space=await navigator.storage.estimate().catch(()=>({quota:undefined,usage:undefined}));
      if(space.quota!==undefined&&space.usage!==undefined&&space.quota-space.usage < (m.snapshot.uncompressedBytes??0)*3+m.snapshot.bytes)throw Error('本机存储空间不足，请清理空间后重试。');
    }
    const delta=current && stateHash(current.records)===current.stateSha256 ? m.deltas.find(d=>d.fromVersion===current.releaseVersion&&d.fromStateSha256===current.stateSha256&&d.file.bytes<m.snapshot.bytes):undefined;
    const download=async(file:FileDescriptor,message:string)=>{
      progress(message,0);
      const bytes=await get(file.path,Math.min(file.bytes,limits.compressed),received=>progress(message,received/file.bytes));
      progress('正在解压并校验资料…');
      return unpack(bytes,file,signal);
    };
    let rows;
    if(delta&&current){
      try {const changed=await download(delta.file,'正在下载增量资料…');if(changed.length!==delta.changedRecordCount)throw Error('增量记录数不一致。');
        const merged=new Map(current.records.map(r=>[r.id,r]));changed.forEach(r=>merged.set(r.id,r));rows=[...merged.values()];verifyState(rows,m,current.records);
      } catch(e){signal?.throwIfAborted();if(e instanceof DownloadError&&![404,410].includes(e.status))throw e;
        rows=await download(m.snapshot,'增量不可用，正在下载完整资料…');}
    } else rows=await download(m.snapshot,'正在下载完整演出档案…');
    progress('正在校验并保存到本机…');signal?.throwIfAborted();verifyState(rows,m,current?.records);
    const old=await store.readCatalog();
    const candidate:PublicRelease={channel:c,channelETag,id:'fddm',datasetId:'fddm',releaseVersion:m.releaseVersion,manifestSha256:c.manifest.sha256,stateSha256:m.stateSha256,
      records:rows,aliases:legacyAliases(old,rows,current?.aliases),installedAt:new Date().toISOString(),manifest:m};
    const snapshot=projectRelease(candidate);signal?.throwIfAborted();
    await store.installPublicRelease(candidate,snapshot,current?.manifestSha256,signal);
    progress(`更新完成 · r${m.releaseVersion} · ${snapshot.count} 场演出`);
    return {release:candidate,snapshot,changed:true};
  } finally {active.delete(store.name);}
}
