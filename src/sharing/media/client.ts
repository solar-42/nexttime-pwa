import {limits} from '../../../shared/sharing/policy';
export interface PreparedAsset {assetId:string;blob:Blob;sha256:string;mimeType:string;width:number;height:number;durationMs:number|null}
export interface MediaInput {assetId:string;blob:Blob;kind:'photo'|'video'}
export function prepareMedia(input:MediaInput,options:{signal:AbortSignal;onPhase?:(phase:string)=>void}):Promise<PreparedAsset>{
 options.signal.throwIfAborted();
 if(typeof Worker==='undefined')return Promise.reject(Error('此浏览器不支持后台媒体处理，请换用较新的浏览器。'));
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./prepare.worker.ts',import.meta.url),{type:'module'});
  const cleanup=()=>{clearTimeout(timer);options.signal.removeEventListener('abort',abort);worker.terminate();};
  const fail=(reason:unknown)=>{cleanup();reject(reason);};
  const abort=()=>fail(new DOMException('已取消处理；原文件未修改。','AbortError'));
  const timer=setTimeout(()=>fail(Error('媒体处理超时，请缩小素材或排除此项后重试。')),limits.mediaTimeoutMs);
  options.signal.addEventListener('abort',abort,{once:true});
  worker.onmessage=({data})=>{if(data.type==='phase')options.onPhase?.(data.phase);else if(data.type==='done'){cleanup();resolve(data.result);}else if(data.type==='error')fail(Error(data.message));};
  worker.onerror=()=>fail(Error('媒体处理未完成；原文件已保留，请转换或排除此项。'));
  worker.postMessage(input);
 });
}
