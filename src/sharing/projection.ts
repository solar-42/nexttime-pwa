import type {PublicationSelection,ConsentBody} from '../../shared/sharing/contracts';
import {validateSelection,limits} from '../../shared/sharing/policy';
import type {PublicationSource} from './source';
import {publicationId} from './identity-map';
import {validatePublicLink} from './links';
import {hash,jcs} from '../memories/archive/vendor/validator.js';
import {stableId} from '../memories/archive/model';
const unknownTime=()=>({precision:'unknown',value:null,timeZone:null});
export function publicOccurrence(time:any,exact:boolean) {
 if(!time||time.precision==='unknown')return unknownTime();
 if(time.precision==='date')return {precision:'date',value:time.value,timeZone:null};
 if(exact)return {precision:'instant',value:time.value,timeZone:time.timeZone};
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:time.timeZone??'UTC',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(time.value));
 const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));
 return {precision:'date',value:`${p.year}-${p.month}-${p.day}`,timeZone:null};
}
export function buildConsentHash(input:ConsentBody){return hash(jcs(input));}
export function projectSelection(source:PublicationSource,s:PublicationSelection,namespace:string):{content:any;blobs:Record<string,Blob>} {
 validateSelection(s);
 const c=source.archive.manifest.content.private.content;
 const event=c.events.find((e:any)=>e.id===s.eventId),memory=c.memories.find((m:any)=>m.id===s.memoryId&&m.eventId===s.eventId);
 if(!event||!memory)throw Error('必须选择同一场演出的一份回忆。');
 const id=(kind:string,value:string)=>publicationId(namespace,kind,value);
 const selected=new Set(s.fragmentIds),selectedAssets=new Set(s.assetIds);
 if(s.fragmentIds.some(fid=>!memory.fragments.some((f:any)=>f.id===fid)))throw Error('选择了不属于这份回忆的片段。');
 const fragments=memory.fragments.filter((f:any)=>selected.has(f.id));
 const pending=s.includePendingMedia?memory.pendingMedia:[];
 const allowed=new Set([...fragments.flatMap((f:any)=>f.media),...pending].map((r:any)=>r.assetId));
 if(s.assetIds.some(a=>!allowed.has(a)))throw Error('媒体必须来自选中的片段或已勾选的待整理素材。');
 const assets=c.assets.filter((a:any)=>selectedAssets.has(a.id));
 if(assets.length!==selectedAssets.size)throw Error('找不到所选媒体。');
 const photos=assets.filter((a:any)=>a.kind==='photo'),videos=assets.filter((a:any)=>a.kind==='video');
 if(photos.length>limits.photos||videos.length>limits.videos)throw Error('公开图片或视频数量超出上限。');
 for(const aid of [s.coverAssetId,s.publisher.avatarAssetId,...s.extraPreviewAssetIds])if(aid&&!photos.some((a:any)=>a.id===aid))throw Error('封面、头像和补充图片必须是已选照片。');
 if(s.coverAssetId&&s.extraPreviewAssetIds.includes(s.coverAssetId))throw Error('补充图片不能与封面重复。');
 const authors=new Map<string,any>();
 function author(aid:string|null){if(!aid)return null;const a=c.authors.find((a:any)=>a.id===aid);if(!a)throw Error('来源作者缺失。');const out={id:id('author',a.id),displayName:a.displayName};authors.set(out.id,out);return out.id;}
 function credits(values:any[]){return values.map(a=>{if(a.description.length>2000)throw Error('来源说明过长。');return {authorId:author(a.authorId),objectId:a.objectId,revisionId:a.revisionId,description:a.description,url:a.url?validatePublicLink(a.url).url:null};});}
 const links=(items:any[])=>items.map(l=>({title:l.title,url:validatePublicLink(l.url).url}));
 const revision=(value:unknown)=>stableId(jcs(value));
 const withRevision=(value:any)=>({...value,revisionId:revision(value)});
 const provenance={authorId:author(memory.authorId),objectId:null,revisionId:null,description:source.legacy?'由旧 PWA 文件迁移，来源署名未验证':'从 NextTime 文件选择的片段；文件署名为来源声明，未经网站身份认证',url:null};
 const blobs:Record<string,Blob>={};
 const outputAssets=assets.map((a:any,i:number)=>{
  const blob=source.archive.blobs[`private/${a.blobSha256}`];if(!blob)throw Error('所选媒体字节缺失。');
  if(blob.size>(a.kind==='photo'?limits.photoBytes:limits.videoBytes))throw Error('单图上限 10 MiB，单视频上限 30 MiB。');
  blobs[`private/${a.blobSha256}`]=blob;
  const ext:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif','image/heic':'heic','image/heif':'heif','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm'};
  return withRevision({id:id('asset',a.id),authorId:author(a.authorId),createdAt:null,updatedAt:null,name:`${a.kind}-${String(i+1).padStart(3,'0')}.${ext[a.mimeType]}`,kind:a.kind,mimeType:a.mimeType,blobSha256:a.blobSha256,bytes:blob.size,width:a.width,height:a.height,durationMs:a.durationMs,occurredAt:unknownTime(),attribution:credits(a.attribution),publicSource:null});
 });
 const media=(refs:any[])=>refs.filter(r=>selectedAssets.has(r.assetId)).map(r=>({id:id('usage',r.id),assetId:id('asset',r.assetId),caption:r.caption}));
 const outputFragments=fragments.map((f:any)=>withRevision({id:id('fragment',f.id),createdAt:null,updatedAt:null,title:f.title,text:f.text,stage:f.stage,occurredAt:publicOccurrence(f.occurredAt,s.keepExactTime),place:s.keepFragmentPlace?f.place:'',links:links(f.links),media:media(f.media),coverAssetId:f.coverAssetId&&selectedAssets.has(f.coverAssetId)?id('asset',f.coverAssetId):null,attribution:credits(f.attribution)}));
 function extra(key:string,title:string,text:string,refs:any[]){outputFragments.push(withRevision({id:id('fragment',key),createdAt:null,updatedAt:null,title,text,stage:'other',occurredAt:unknownTime(),place:'',links:[],media:refs,coverAssetId:null,attribution:[]}));}
 if(s.includeNote&&memory.note?.trim())extra('note','备忘',memory.note,[]);
 const pendingRefs=media(pending);if(pendingRefs.length)extra('pending','待整理素材','',pendingRefs);
 if(!outputFragments.length)throw Error('请至少选择一个片段、备忘或待整理素材。');
 if(outputFragments.length>limits.fragments)throw Error('公开片段超过 250 个。');
 const f=event.fields,l=f.location,t=f.time;
 // All schema-approved background fields are previewed. Public snapshots and bindings never escape.
 const fields={title:f.title,artistNames:[...f.artistNames],performanceType:f.performanceType,originalType:f.originalType,status:f.status,time:{date:t.date,startsAt:t.startsAt,timeZone:t.timeZone},location:{mode:l.mode,countryCode:l.countryCode,region:l.region,city:l.city,venue:l.venue,address:l.address,mapUrl:l.mapUrl?validatePublicLink(l.mapUrl).url:null,coordinates:l.coordinates?{latitude:l.coordinates.latitude,longitude:l.coordinates.longitude,system:l.coordinates.system,precision:l.coordinates.precision}:null},setlistStatus:f.setlistStatus,setlist:f.setlist.map((v:any)=>({id:id('song',v.id),position:v.position,section:v.section,performerNames:[...v.performerNames],parts:v.parts.map((p:any)=>({songId:null,title:p.title,recordingId:null})),note:v.note})),links:links(f.links)};
 const outputEvent=withRevision({id:id('event',event.id),authorId:author(event.authorId),createdAt:null,updatedAt:null,publicRef:null,fields,coverAssetId:null,publicMedia:[]});
 const outputMemory=withRevision({id:id('memory',memory.id),authorId:author(memory.authorId),eventId:outputEvent.id,createdAt:null,updatedAt:null,extent:'fragments',derivedFromRevisionId:id('derived',memory.revisionId),personalTitle:null,flags:null,note:null,coverAssetId:null,fragments:outputFragments,pendingMedia:[],attribution:[...credits(memory.attribution),provenance]});
 return {content:{format:'nexttime.content',schemaVersion:3,public:null,private:{format:'nexttime.private-partition',schemaVersion:1,scope:'fragments',rootEventIds:[outputEvent.id],content:{format:'nexttime.content',schemaVersion:2,authors:[...authors.values()],events:[outputEvent],memories:[outputMemory],assets:outputAssets,publicSnapshots:[],overrides:[],eventBindings:[]}}},blobs};
}
