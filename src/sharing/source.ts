import {decodeArchive,digestBlob,encodeArchive,type Archive} from '../memories/archive/container';
import {buildContent} from '../memories/archive/model';
import {readShareFile} from '../memories/transfer';
import type {PublicationSelection} from '../../shared/sharing/contracts';
import {limits} from '../../shared/sharing/policy';
export interface PublicationSource {archive:Archive;original:File;sourceSha256:string;legacy:boolean}
export async function readPublicationSource(file:File,signal:AbortSignal):Promise<PublicationSource> {
 signal.throwIfAborted();
 if(file.size>limits.packageBytes)throw Error('公开分享文件上限为 100 MiB，请先减少素材后导出。');
 const legacy=await file.slice(0,8).text()!=='NTIME002';
 let archive:Archive;
 if(legacy){const input=await readShareFile(file,{signal});const converted=await buildContent(input.content,{signal});archive=await decodeArchive(await encodeArchive(converted.content,converted.blobs,{signal}),{signal});}
 else archive=await decodeArchive(file,{signal});
 if(!archive.manifest.content.private?.content.memories.length)throw Error('这份文件不包含个人回忆，不能发布为公开回忆。');
 return {archive,original:file,sourceSha256:await digestBlob(file,{signal}),legacy};
}
export function initialSelection(source:PublicationSource,displayName='听歌的人',memoryId?:string):PublicationSelection {
 const c=source.archive.manifest.content.private.content;
 const memory=memoryId?c.memories.find((m:any)=>m.id===memoryId):c.memories[0];
 if(!memory)throw Error('找不到这份回忆。');
 const event=c.events.find((e:any)=>e.id===memory.eventId);
 return {eventId:event.id,memoryId:memory.id,fragmentIds:[],assetIds:[],includeNote:false,includePendingMedia:false,keepExactTime:false,keepFragmentPlace:false,
  coverAssetId:null,extraPreviewAssetIds:[],title:event.fields.title.slice(0,160),summary:'',publisher:{publisherId:'local',displayName,avatarAssetId:null}};
}
