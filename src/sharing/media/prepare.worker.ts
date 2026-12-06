/// <reference lib="webworker" />
import {prepareImage} from './image';
import {prepareVideo} from './video';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import type {MediaInput} from './client';
const scope=self as DedicatedWorkerGlobalScope;
scope.onmessage=async({data}:{data:MediaInput})=>{
 try{
  const signal=new AbortController().signal;
  scope.postMessage({type:'phase',phase:data.kind==='photo'?'正在重编码照片并移除文件元数据':'正在重新封装视频并移除容器元数据'});
  const result=data.kind==='photo'?await prepareImage(data.blob,signal):await prepareVideo(data.blob,signal);
  const digest=sha256.create();for(let offset=0;offset<result.blob.size;offset+=1024*1024)digest.update(new Uint8Array(await result.blob.slice(offset,offset+1024*1024).arrayBuffer()));
  const hash=bytesToHex(digest.digest());
  scope.postMessage({type:'done',result:{...result,assetId:data.assetId,sha256:hash}});
 }catch(reason){scope.postMessage({type:'error',message:reason instanceof Error?reason.message:'媒体处理失败。'});}
};
