import {expect,test} from 'vitest';
import {shareFile} from '../../src/memories/transfer';
import {decodeArchive,encodeArchive} from '../../src/memories/archive/container';
import {readPublicationSource,initialSelection} from '../../src/sharing/source';
import {projectSelection,buildConsentHash} from '../../src/sharing/projection';
import {validatePublicLink} from '../../src/sharing/links';
import {hash,jcs} from '../../src/memories/archive/vendor/validator.js';
const signal=()=>new AbortController().signal;
async function fixture(){
 const fragments=[{id:crypto.randomUUID(),title:'',text:'公开片段',time:'2026-12-03T20:00',place:'酒店秘密地址',link:''},{id:crypto.randomUUID(),title:'私密标题',text:'隐藏正文',time:'',place:'',link:''}];
 const attachments=fragments.map((f,i)=>({id:crypto.randomUUID(),owner:'mine',fragmentId:f.id,name:i?'私人文件.jpg':'设备序号.jpg',blob:new Blob([i?'HIDDEN_BYTES':'SELECTED_BYTES'],{type:'image/jpeg'})}));
 const file=await shareFile({title:'合成演出',date:'2026-12-03',location:'上海',songs:['歌'],links:[],note:'秘密备忘',fragments},{attachments});
 const source=await readPublicationSource(file,signal());const selection=initialSelection(source,'听歌的人');
 selection.fragmentIds=[fragments[0].id];selection.assetIds=[attachments[0].id];selection.coverAssetId=attachments[0].id;
 return {source,selection,fragments,attachments};
}
test('external source selects no private fragments or assets by default',async()=>{
 const {source}=await fixture();const s=initialSelection(source,'听歌的人');
 expect(s.fragmentIds).toEqual([]);expect(s.assetIds).toEqual([]);expect(s.includeNote).toBe(false);expect(s.keepExactTime).toBe(false);
});
test('public projection removes hidden bytes, personal flags, exact time, file names and private place',async()=>{
 const {source,selection,fragments}=await fixture();
 const result=projectSelection(source,selection,crypto.randomUUID());
 const binary=await encodeArchive(result.content,result.blobs);const read=await decodeArchive(binary);
 const text=await binary.text();for(const hidden of ['秘密备忘','隐藏正文','HIDDEN_BYTES','酒店秘密地址','设备序号.jpg',fragments[0].id])expect(text).not.toContain(hidden);
 expect(read.manifest.content.public).toBeNull();const c=read.manifest.content.private.content;
 expect(c.memories[0].flags).toBeNull();expect(c.memories[0].note).toBeNull();expect(c.memories[0].fragments[0].occurredAt.precision).toBe('date');
 expect(c.assets).toHaveLength(1);expect(c.publicSnapshots).toEqual([]);expect(c.overrides).toEqual([]);
});
test('selection and covers must belong to the selected memory; malformed selection rejected',async()=>{
 const {source,selection,attachments}=await fixture();
 expect(()=>projectSelection(source,{...selection,coverAssetId:attachments[1].id},'namespace')).toThrow();
 expect(()=>projectSelection(source,{...selection,fragmentIds:['forged']},'namespace')).toThrow();
 expect(()=>projectSelection(source,{...selection,assetIds:[attachments[1].id]},'namespace')).toThrow();
 expect(()=>projectSelection(source,{...selection,secret:'x'} as any,'namespace')).toThrow();
});
test('explicitly selected notes become visible fragments and occurrence keeps original date in its timezone',async()=>{
 const {source,selection}=await fixture();source.archive.manifest.content.private.content.memories[0].fragments[0].occurredAt={precision:'instant',value:'2026-12-03T23:30:00Z',timeZone:'Asia/Shanghai'};
 const result=projectSelection(source,{...selection,includeNote:true},'same');const m=result.content.private.content.memories[0];
 expect(m.fragments[0].occurredAt.value).toBe('2026-12-04');expect(m.fragments.some((f:any)=>f.text==='秘密备忘')).toBe(true);expect(m.note).toBeNull();
});
test('source rejects public-only and damaged files, accepts legacy text',async()=>{
 const old=new File([JSON.stringify({format:'nexttime-pwa',version:1,title:'旧回忆',date:null,location:'',songs:[],links:[],note:'',fragments:[]})],'old.nexttime');
 expect((await readPublicationSource(old,signal())).legacy).toBe(true);
 const file=await shareFile({title:'公共演出',date:null,location:'',songs:[],links:[],note:'',fragments:[]},{scope:'public_event'});
 await expect(readPublicationSource(file,signal())).rejects.toThrow('不包含个人回忆');
 await expect(readPublicationSource(new File(['NTIME002bad'],'bad.nexttime'),signal())).rejects.toThrow();
});
test('public links reject credentials, local targets and secret query or fragment parameters',()=>{
 for(const url of ['http://example.com','https://localhost/a','https://127.0.0.1','https://[::1]','https://example.local','https://example.com/?access_token=private','https://example.com/#token=private','https://u:p@example.com'])expect(()=>validatePublicLink(url)).toThrow();
 expect(validatePublicLink('https://www.bilibili.com/video/BV123')).toEqual({title:'https://www.bilibili.com/video/BV123',url:'https://www.bilibili.com/video/BV123'});
});
test('consent binds bytes, metadata, cover and identity',()=>{
 const body={policyVersion:'sharing-1' as const,packageSha256:'a'.repeat(64),title:'标题',summary:'',publisher:{publisherId:'local',displayName:'作者',avatarAssetId:null},coverAssetId:null,extraPreviewAssetIds:[],eventAssociation:null};
 expect(buildConsentHash(body)).toBe(hash(jcs(body)));
 expect(buildConsentHash({...body,title:'新标题'})).not.toBe(buildConsentHash(body));
});

test('combined libraries retain only the selected event and its referenced source authors',async()=>{
 const first=await fixture(),second=await fixture();
 const c=first.source.archive.manifest.content.private.content;
 const other=second.source.archive.manifest.content.private.content;
 // Construct a distinct second event/author with the standard exporter.
 const otherFile=await shareFile({title:'SECOND_PRIVATE_EVENT',date:null,location:'秘密城市',songs:[],links:[],note:'第二份备忘',fragments:[]},{author:{id:crypto.randomUUID(),displayName:'另一个作者'}});
 const otherSource=await readPublicationSource(otherFile,signal());const extra=otherSource.archive.manifest.content.private.content;
 c.events.push(...extra.events);c.memories.push(...extra.memories);c.authors.push(...extra.authors);first.source.archive.manifest.content.private.scope='library_export';first.source.archive.manifest.content.private.rootEventIds.push(extra.events[0].id);
 const file=await encodeArchive(first.source.archive.manifest.content,first.source.archive.blobs);const read=await readPublicationSource(new File([file],'library.nexttime'),signal());
 expect(read.archive.manifest.content.private.content.events).toHaveLength(2);
 const projected=projectSelection(read,first.selection,'library');const result=await encodeArchive(projected.content,projected.blobs);
 expect(await result.text()).not.toContain('SECOND_PRIVATE_EVENT');expect(await result.text()).not.toContain('另一个作者');
});

test('attribution survives ID remapping without assigning the publisher as original author',async()=>{
 const {source,selection}=await fixture();const c=source.archive.manifest.content.private.content;const attributed=crypto.randomUUID();
 c.authors.push({id:attributed,displayName:'素材原作者'});c.assets[0].attribution=[{authorId:attributed,objectId:crypto.randomUUID(),revisionId:null,description:'获准转载，保留署名',url:'https://example.com/source'}];
 const out=projectSelection(source,{...selection,publisher:{publisherId:'publisher-not-author',displayName:'发布者',avatarAssetId:null}},'credit');
 expect(out.content.private.content.authors.map((a:any)=>a.displayName)).toContain('素材原作者');
 expect(out.content.private.content.assets[0].attribution[0].description).toBe('获准转载，保留署名');
 expect(out.content.private.content.authors.map((a:any)=>a.displayName)).not.toContain('发布者');
 await encodeArchive(out.content,out.blobs);
});
