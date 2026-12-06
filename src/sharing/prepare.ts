import type {PublicationSelection,PreparedPublication,PublicationView,ConsentBody} from '../../shared/sharing/contracts';
import {limits,POLICY_VERSION} from '../../shared/sharing/policy';
import type {PublicationSource} from './source';
import {projectSelection,buildConsentHash} from './projection';
import {publicationId} from './identity-map';
import {prepareMedia} from './media/client';
import {inspectImage} from './media/inspect';
import {encodeArchive,digestBlob,decodeArchive} from '../memories/archive/container';
import {stableId} from '../memories/archive/model';
import {hash,jcs} from '../memories/archive/vendor/validator.js';
export function consentBody(prepared:Pick<PreparedPublication,'packageSha256'|'policyVersion'|'preview'>):ConsentBody{
 const v=prepared.preview;return {policyVersion:prepared.policyVersion,packageSha256:prepared.packageSha256,title:v.title,summary:v.summary,publisher:v.publisher,coverAssetId:v.coverAssetId,extraPreviewAssetIds:v.extraPreviewAssetIds,eventAssociation:v.event.association};
}
export async function preparePublication(source:PublicationSource,selection:PublicationSelection,namespace:string,signal:AbortSignal,onProgress?:(phase:string,fraction?:number)=>void):Promise<PreparedPublication>{
 signal.throwIfAborted();const s=structuredClone(selection);const projected=projectSelection(source,s,namespace);const c=projected.content.private.content;
 const blobs:Record<string,Blob>={};let pixels=0;
 // Preflight all selected dimensions before allocating decoded pixels.
 for(const asset of c.assets)if(asset.kind==='photo'){const info=await inspectImage(projected.blobs[`private/${asset.blobSha256}`]);pixels+=info.width*info.height;if(pixels>limits.totalPixels)throw Error('所选照片总像素过多，请分批整理。');signal.throwIfAborted();}
 for(let i=0;i<c.assets.length;i++){
  const asset=c.assets[i];onProgress?.(`正在处理素材 ${i+1}/${c.assets.length}`,i/(c.assets.length+1));
  const result=await prepareMedia({assetId:asset.id,blob:projected.blobs[`private/${asset.blobSha256}`],kind:asset.kind},{signal,onPhase:phase=>onProgress?.(`${i+1}/${c.assets.length} · ${phase}`,i/(c.assets.length+1))});
  Object.assign(asset,{mimeType:result.mimeType,blobSha256:result.sha256,bytes:result.blob.size,width:result.width,height:result.height,durationMs:result.durationMs,name:`${asset.kind}-${String(i+1).padStart(3,'0')}.${result.mimeType==='image/jpeg'?'jpg':result.mimeType==='image/png'?'png':'mp4'}`});
  const {revisionId:_,...body}=asset;asset.revisionId=stableId(jcs(body));blobs[`private/${result.sha256}`]=result.blob;
 }
 signal.throwIfAborted();onProgress?.('正在封装公开副本',c.assets.length/(c.assets.length+1));
 const blob=await encodeArchive(projected.content,blobs,{signal});if(blob.size>limits.packageBytes)throw Error('公开副本超过 100 MiB，请减少素材。');
 const file=new File([blob],'NextTime-公开副本.nexttime',{type:'application/octet-stream'});
 const preview=publicationView(projected.content,{...s,publisher:{...s.publisher,avatarAssetId:s.publisher.avatarAssetId?publicationId(namespace,'asset',s.publisher.avatarAssetId):null},coverAssetId:s.coverAssetId?publicationId(namespace,'asset',s.coverAssetId):null,extraPreviewAssetIds:s.extraPreviewAssetIds.map(id=>publicationId(namespace,'asset',id))},file.size);
 const body={file,packageSha256:await digestBlob(file,{signal}),contentSha256:hash(jcs(projected.content)),policyVersion:POLICY_VERSION,preview,storageEstimateBytes:file.size+Object.values(blobs).reduce((sum,b)=>sum+b.size,0)};
 onProgress?.('公开副本已准备好，请检查预览',1);return {...body,consentSha256:buildConsentHash(consentBody(body))};
}
export function publicationView(content:any,s:Pick<PublicationSelection,'title'|'summary'|'publisher'|'coverAssetId'|'extraPreviewAssetIds'>,bytes:number):PublicationView{
 const c=content.private.content,e=c.events[0],m=c.memories[0],f=e.fields;
 const credit=(items:any[])=>items.map(a=>[a.authorId&&c.authors.find((x:any)=>x.id===a.authorId)?.displayName,a.description,a.url].filter(Boolean).join(' · '));
 return {title:s.title,summary:s.summary,publisher:s.publisher,event:{title:f.title,date:f.time.date,country:f.location.countryCode,region:f.location.region,city:f.location.city,venue:f.location.venue,type:f.performanceType,association:null},
  background:{artists:f.artistNames,address:f.location.address,mapUrl:f.location.mapUrl,coordinates:f.location.coordinates?`${f.location.coordinates.latitude}, ${f.location.coordinates.longitude} (${f.location.coordinates.system}, ${f.location.coordinates.precision})`:null,startsAt:f.time.startsAt,timeZone:f.time.timeZone,originalType:f.originalType,status:f.status,mode:f.location.mode,setlistStatus:f.setlistStatus,songs:f.setlist.map((song:any)=>[song.position,song.section,song.performerNames.join(' / '),song.parts.map((p:any)=>p.title).join(' / '),song.note].filter(Boolean).join(' · ')),links:f.links,credits:credit(m.attribution),authors:c.authors.map((a:any)=>a.displayName)},
  fragments:m.fragments.map((v:any)=>({id:v.id,title:v.title,text:v.text,dateTime:v.occurredAt.value,timeZone:v.occurredAt.timeZone,stage:v.stage,place:v.place||null,assetIds:v.media.map((r:any)=>r.assetId),captions:v.media.map((r:any)=>({assetId:r.assetId,text:r.caption})),links:v.links,credits:credit(v.attribution)})),
  assets:c.assets.map((a:any)=>({id:a.id,kind:a.kind,mimeType:a.mimeType,bytes:a.bytes,width:a.width,height:a.height,description:a.name,credits:credit(a.attribution)})),
  coverAssetId:s.coverAssetId,extraPreviewAssetIds:s.extraPreviewAssetIds,photoCount:c.assets.filter((a:any)=>a.kind==='photo').length,videoCount:c.assets.filter((a:any)=>a.kind==='video').length,fragmentCount:m.fragments.length,packageBytes:bytes};
}
export async function readPrepared(prepared:PreparedPublication,signal:AbortSignal){
 if(await digestBlob(prepared.file,{signal})!==prepared.packageSha256)throw Error('草稿副本校验失败，请重新准备。');
 const archive=await decodeArchive(prepared.file,{signal});if(archive.manifest.contentSha256!==prepared.contentSha256||buildConsentHash(consentBody(prepared))!==prepared.consentSha256)throw Error('草稿预览与文件不一致，请重新准备。');
 const actual=publicationView(archive.manifest.content,prepared.preview,prepared.file.size);
 if(jcs(actual)!==jcs(prepared.preview))throw Error('草稿预览与文件不一致，请重新准备。');
 return archive;
}
