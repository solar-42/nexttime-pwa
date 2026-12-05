import type { Attachment, ShareContent, LocalEvent, PersonalMemory } from '../store';
import { hash, jcs } from './vendor/validator.js';
import { digestBlob, type Archive, type TransferOptions } from './container';
export type ExportOptions = TransferOptions & {attachments?:Attachment[];scope?:'public_event'|'full_event'|'fragments';event?:LocalEvent;memory?:PersonalMemory;author?:{id:string;displayName:string};publicSource?:{record:any;records:any[];releaseVersion:number}};
export function stableId(value:string) {const h=hash(value);return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;}
const uuid = (value:string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) ? value : stableId(value);
const revision = (value:unknown) => stableId(jcs(value));
const unknownTime = () => ({precision:'unknown',value:null,timeZone:null});
function occurrence(value:string) {
  if (!value) return unknownTime();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return {precision:'date',value,timeZone:null};
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))throw Error('片段时间无效，请修正后再导出。');
  return {precision:'instant',value:date.toISOString(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone};
}
function links(values:string[]) {return values.map(url=>{
  const parsed=new URL(url);
  if(parsed.protocol!=='https:' || parsed.username || parsed.password)throw Error('新版文件只支持 HTTPS 链接，请修正链接后导出。');
  return {title:url.slice(0,300),url};
});}
export async function buildContent(view:ShareContent, options:ExportOptions = {}):Promise<{content:any;blobs:Record<string,Blob>}> {
  options.signal?.throwIfAborted();
  const eventId=uuid(options.event?.id ?? options.publicSource?.record.id ?? `event:${view.title}:${view.date}:${view.location}`);
  const scope=options.scope ?? 'full_event';
  const author=options.author ?? {id:stableId(`author:${eventId}`),displayName:'NextTime 用户'};
  const source=options.event, memory=options.memory;
  let fields:any={title:view.title,artistNames:[],performanceType:source?.type ? ({'巡演专场':'concert','音乐节':'festival','晚会商演':'commercial_gala'} as const)[source.type] : null,
    originalType:null,status:'unknown',time:{date:view.date,startsAt:null,timeZone:null},
    location:{mode:source?.city==='线上'?'online':'physical',countryCode:null,region:source?.region || null,city:source?.city || view.location || null,
      venue:source?.venue || null,address:source?.address || null,mapUrl:source?.mapUrl || null,
      coordinates:source?.point ? {latitude:source.point.lat,longitude:source.point.lng,system:source.point.system==='GCJ-02'?'GCJ02':'WGS84',precision:'venue'} : null},
    setlistStatus:view.songs.length?'partial':'unknown',setlist:view.songs.map((title,index)=>({id:stableId(`${eventId}/song/${index}`),position:index+1,section:'main',performerNames:[],parts:[{songId:null,title,recordingId:null}],note:null})),links:links(view.links)};
  const publicSnapshots:any[]=[];let publicRef:any=null;
  if(options.publicSource && scope!=='fragments') {
    const {record,records,releaseVersion}=options.publicSource;
    publicRef={datasetId:'fddm',recordId:record.id,revision:record.revision,releaseVersion,recordSha256:hash(jcs(record))};
    publicSnapshots.push({reference:publicRef,record:structuredClone(record)});
    const name=(id:string)=>records.find(r=>r.id===id)?.data.name ?? '';
    const d=record.data;
    const baseline={title:d.title,artistNames:d.artistIds.map(name).filter(Boolean),performanceType:d.performanceType,originalType:d.originalType,status:d.status,time:structuredClone(d.time),location:structuredClone(d.location),setlistStatus:d.setlistStatus,
      setlist:d.setlist.map((entry:any)=>({id:entry.id,position:entry.position,section:entry.section,performerNames:entry.performerIds.map(name).filter(Boolean),parts:structuredClone(entry.parts),note:entry.note})),
      links:d.links.map((link:any)=>({title:link.label || link.url.slice(0,300),url:link.url}))};
    fields=scope==='public_event'?baseline:{...fields,artistNames:baseline.artistNames,originalType:baseline.originalType,status:baseline.status,setlistStatus:baseline.setlistStatus,setlist:baseline.setlist,links:baseline.links};
  }
  const event={id:eventId,authorId:scope==='public_event'?null:author.id,revisionId:revision(fields),createdAt:null,updatedAt:null,publicRef,fields,coverAssetId:null,publicMedia:[]};
  const assets:any[]=[];const blobs:Record<string,Blob>={};
  const attachments=scope==='public_event'?[]:(options.attachments ?? []).filter(a=>view.fragments.some(f=>f.id===a.fragmentId));
  for(const attachment of attachments) {
    const digest=await digestBlob(attachment.blob,options);
    const mime=attachment.blob.type==='image/jpg'?'image/jpeg':attachment.blob.type;
    if(!['image/jpeg','image/png','image/webp','image/heic','image/heif','image/avif','video/mp4','video/webm','video/quicktime'].includes(mime))throw Error(`不支持的媒体类型：${attachment.name}。请转换后再导出。`);
    const id=uuid(attachment.id);
    assets.push({id,authorId:author.id,revisionId:stableId(digest),createdAt:null,updatedAt:null,name:attachment.name,kind:mime.startsWith('image/')?'photo':'video',mimeType:mime,blobSha256:digest,bytes:attachment.blob.size,width:null,height:null,durationMs:null,occurredAt:unknownTime(),attribution:attachment.attribution ?? [],publicSource:null});
    blobs[`private/${digest}`]=attachment.blob;
  }
  const fragments=scope==='public_event'?[]:view.fragments.map(f=>{
    const media=attachments.filter(a=>a.fragmentId===f.id).map(a=>({id:stableId(`usage:${f.id}:${a.id}`),assetId:uuid(a.id),caption:''}));
    const fragment={id:uuid(f.id),createdAt:null,updatedAt:null,title:f.title,text:f.text,stage:f.stage ?? 'other',occurredAt:f.sourceOccurrence ?? occurrence(f.time),place:f.place,
      links:f.sourceLinks ?? links(f.link?[f.link]:[]),media,coverAssetId:media.find(m=>assets.find(a=>a.id===m.assetId)?.kind==='photo')?.assetId ?? null,attribution:f.attribution ?? []};
    return {...fragment,revisionId:revision(fragment)};
  });
  const flags={offline:memory?.attendedInPerson ?? null,online:memory?.watchedOnline ?? null,wish:memory?.wished ?? null,organized:memory?.organized ?? null};
  const partial=scope==='fragments';
  const m={id:stableId(`memory:${eventId}:${author.id}`),authorId:author.id,eventId,createdAt:memory?.createdAt ?? null,updatedAt:null,
    extent:partial?'fragments':'full',derivedFromRevisionId:partial?revision(memory ?? view):null,personalTitle:null,flags:partial?null:flags,note:partial?null:view.note,coverAssetId:null,fragments,pendingMedia:[],attribution:[]};
  const memories=scope==='public_event'?[]:[{...m,revisionId:revision(m)}];
  return {content:{format:'nexttime.content',schemaVersion:3,public:null,private:{format:'nexttime.private-partition',schemaVersion:1,scope,rootEventIds:[eventId],
    content:{format:'nexttime.content',schemaVersion:2,authors:scope==='public_event'?[]:[author],events:[event],memories,assets,publicSnapshots,overrides:[],eventBindings:[]}}},blobs};
}
export interface ImportedItem {key:string;content:ShareContent;attachments:Omit<Attachment,'owner'>[]}
function displayTime(time:any) {
  if(time?.precision==='date')return time.value;
  if(time?.precision!=='instant')return '';
  try {
    const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:time.timeZone ?? 'UTC',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(time.value));
    const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  }catch{return time.value;}
}
export function projectArchive(archive:Archive):ImportedItem[] {
  const items:ImportedItem[]=[];
  const c=archive.manifest.content.private?.content;
  if(c)for(const event of c.events) {
    const memories=c.memories.filter((m:any)=>m.eventId===event.id);
    for(const memory of (memories.length?memories:[null])) {
      const attachments:Omit<Attachment,'owner'>[]=[];
      const appendMedia=(refs:any[],fragmentId:string)=>refs.forEach(ref=>{
        const asset=c.assets.find((a:any)=>a.id===ref.assetId);
        attachments.push({id:crypto.randomUUID(),fragmentId,name:asset.name,attribution:asset.attribution.map((a:any)=>({...a,authorId:null,description:[a.authorId && c.authors.find((author:any)=>author.id===a.authorId)?.displayName,a.description].filter(Boolean).join(" · ")})),blob:archive.blobs[`private/${asset.blobSha256}`]});
      });
      const fragments=(memory?.fragments ?? []).map((f:any)=>{
        appendMedia(f.media,f.id);
        const attribution=[...f.attribution.map((a:any)=>({...a,authorId:null})),{authorId:null,objectId:f.id,revisionId:f.revisionId,description:`来自 ${c.authors.find((a:any)=>a.id===memory?.authorId)?.displayName ?? 'NextTime 分享者'} · ${event.fields.title}`,url:null}];
        return {id:f.id,title:f.title,text:f.text,time:displayTime(f.occurredAt),place:f.place,link:f.links[0]?.url ?? '',stage:f.stage,sourceOccurrence:f.occurredAt,sourceLinks:f.links,attribution};
      });
      const extras=[...event.publicMedia,...(memory?.pendingMedia ?? [])];
      for(const id of [event.coverAssetId,memory?.coverAssetId])if(id&&!extras.some((r:any)=>r.assetId===id))extras.push({assetId:id});
      if(extras.length){const id=stableId(`pending:${event.id}:${memory?.id}`);appendMedia(extras,id);fragments.unshift({id,title:'封面与待整理素材',text:'',time:'',place:'',link:'',stage:'other'});}
      items.push({key:memory?.id ?? event.id,content:fieldsView(event.fields,memory?.personalTitle || event.fields.title,memory?.note ?? '',fragments),attachments});
    }
  }
  const records=archive.manifest.content.public?.records ?? [];
  for(const record of records.filter((r:any)=>r.kind==='event')) {
    const attachments:Omit<Attachment,'owner'>[]=[];const fragmentId=stableId(`public-media:${record.id}`);
    for(const usage of record.data.media ?? []) {
      const media=records.find((r:any)=>r.id===usage.mediaId);
      const file=media?.data.files.find((f:any)=>f.role==='display') ?? media?.data.files[0];
      if(file)attachments.push({id:crypto.randomUUID(),fragmentId,name:media.data.title ?? '公共图片',attribution:[{authorId:null,objectId:media.id,revisionId:null,description:media.data.rights.attribution,url:media.data.sourceUrl}],blob:archive.blobs[`public/${file.sha256}`]});
    }
    items.push({key:`public:${record.id}`,content:fieldsView(record.data,record.data.title,'',attachments.length?[{id:fragmentId,title:'公共图片',text:'',time:'',place:'',link:''}]:[]),attachments});
  }
  if(!items.length)items.push({key:'catalog',content:{title:'NextTime 公共资料包',date:null,location:'',songs:[],links:[],note:`含 ${records.length} 条公共记录；原始资料完整保存在文件中。`,fragments:[]},attachments:[]});
  return items;
}
function fieldsView(fields:any,title:string,note:string,fragments:any[]):ShareContent {
  return {title,date:fields.time.date,location:[fields.location.city,fields.location.venue].filter(Boolean).join(' · '),songs:fields.setlist.map((s:any)=>s.parts.map((p:any)=>p.title).join(' / ')),links:fields.links.map((l:any)=>l.url),note,fragments};
}
