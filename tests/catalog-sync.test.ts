import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryStore } from '../src/memories/store';
import { updatePublicCatalog } from '../src/public-catalog/sync';
import { records, release } from './fixtures/public-release';
let store: MemoryStore;
beforeEach(()=>{store=new MemoryStore(`release-${crypto.randomUUID()}`);});
afterEach(async()=>{await store.delete();});
const update = (r: ReturnType<typeof release>, signal?: AbortSignal) => updatePublicCatalog(store,()=>{},r.request as typeof fetch,signal);

test('reports actual streamed download fractions and clears them for verification and same-version checks', async()=>{
  const r=release();const events:{message:string;fraction?:number}[]=[];
  const request:typeof fetch=async(input,init)=>{
    const path=String(input);const bytes=r.assets.get(path);
    if(!path.endsWith('.gz')||!bytes)return r.request(input);
    const middle=Math.floor(bytes.length/2);
    return new Response(new ReadableStream({start(controller){
      controller.enqueue(bytes.slice(0,middle));controller.enqueue(bytes.slice(middle));controller.close();
    }}));
  };
  await updatePublicCatalog(store,(message,fraction)=>events.push({message,fraction}),request);
  const downloaded=events.filter(e=>e.fraction!==undefined);
  const bytes=r.manifest.snapshot.bytes;
  expect(downloaded.map(e=>e.fraction)).toEqual([0,Math.floor(bytes/2)/bytes,1]);
  expect(events[0]).toEqual({message:'正在检查公共资料发行版…',fraction:undefined});
  expect(events.slice(events.indexOf(downloaded.at(-1)!)+1).every(e=>e.fraction===undefined)).toBe(true);
  expect(events.at(-1)?.message).toContain('更新完成');
  events.length=0;
  await updatePublicCatalog(store,(message,fraction)=>events.push({message,fraction}),r.request as typeof fetch);
  expect(events.every(e=>e.fraction===undefined)).toBe(true);
  expect(events.at(-1)?.message).toContain('已是最新资料');
});

test('groups overseas concerts by country and domestic concerts by province', async()=>{
  const rows=records();const event=rows.find(r=>r.kind==='event')!;
  Object.assign(event.data.location,{countryCode:'US',region:'California',city:'Los Angeles'});
  await update(release(1,rows));
  expect((await store.readCatalog())?.concerts[0].region).toBe('美国');
  event.revision++;
  Object.assign(event.data.location,{countryCode:'CN',region:'浙江省',city:'杭州市'});
  await update(release(2,rows));
  expect((await store.readCatalog())?.concerts[0].region).toBe('浙江省');
});

test('downloads a verified release, stores every record kind and reopens offline without creating memories', async()=>{
  const r=release(); await update(r);
  expect((await store.readCatalog())?.concerts).toMatchObject([{id:'aacb3d10-692e-52d7-a460-35045eb4ca03',date:'2026-11-28',type:'巡演专场',songs:['灯光亮起']}]);
  expect((await store.readPublicRelease())?.records).toHaveLength(8);
  expect(await store.list()).toEqual([]);
  store.close(); await store.open();
  expect((await store.readPublicRelease())?.releaseVersion).toBe(1);
  await expect(updatePublicCatalog(store,()=>{},async()=>{throw Error('offline');})).rejects.toThrow();
  expect((await store.readCatalog())?.count).toBe(1);
});
test('selects a matching delta and does not replace private memory or local edits',async()=>{
  const old=records();await update(release(1,old)); const event=old.find(r=>r.kind==='event')!;
  await store.openConcert({id:event.id,name:'我的演出',date:null,city:null,venue:null},{attendedInPerson:true});
  await store.updateDetails(event.id,{note:'私人的备忘'});
  await store.saveConcertEdit({id:event.id,name:'我的修正'});
  const next=structuredClone(old); const changed=next.find(r=>r.kind==='event')!; changed.revision++;changed.data.title='更新的公共名称';
  const r=release(2,next,{version:1,rows:old});await update(r);
  expect(r.visited).toContain('/api/catalog/releases/2/delta-from-1.ndjson.gz');
  expect(r.visited).not.toContain('/api/catalog/releases/2/snapshot.ndjson.gz');
  expect((await store.readCatalog())?.concerts[0].kind).toBe('更新的公共名称');
  expect(await store.list()).toMatchObject([{event:{name:'我的演出'},memory:{note:'私人的备忘',attendedInPerson:true}}]);
  expect(await store.listConcertEdits()).toEqual([{id:event.id,name:'我的修正'}]);
});
test('same version only checks channel, rejects rollback and preserves verified local release on corruption',async()=>{
  await update(release());const same=release();await update(same);expect(same.visited).toEqual(['/api/catalog/latest.json']);
  const next=records();next.find(r=>r.kind==='event')!.revision=2;
  const r=release(2,next);r.assets.set('/api/catalog/releases/2/snapshot.ndjson.gz',new Uint8Array([1,2,3]));
  await expect(update(r)).rejects.toThrow();expect((await store.readPublicRelease())?.releaseVersion).toBe(1);
  await update(release(2,next)); await expect(update(release())).rejects.toThrow();
  expect((await store.readPublicRelease())?.releaseVersion).toBe(2);
});
test.each(['revision','missing','reference','schema'])('rejects invalid %s state atomically',async issue=>{
  const old=records();await update(release(1,old));const next=structuredClone(old);const event=next.find(r=>r.kind==='event')!;
  if(issue==='revision')event.data.title='未递增修订';
  if(issue==='missing')next.splice(next.findIndex(r=>r.kind==='event'),1);
  if(issue==='reference'){event.revision++;event.data.artistIds=['11111111-1111-4111-8111-111111111111'];}
  if(issue==='schema')event.schemaVersion=99;
  await expect(update(release(2,next))).rejects.toThrow();expect((await store.readPublicRelease())?.releaseVersion).toBe(1);
});
test('falls back to snapshot when delta is missing, but never commits an aborted request',async()=>{
  const old=records();await update(release(1,old));const next=records();next.find(r=>r.kind==='event')!.revision=2;
  const r=release(2,next,{version:1,rows:old});r.assets.delete('/api/catalog/releases/2/delta-from-1.ndjson.gz');
  await update(r);expect(r.visited).toContain('/api/catalog/releases/2/snapshot.ndjson.gz');
  const controller=new AbortController();controller.abort();await expect(update(release(3,next),controller.signal)).rejects.toThrow();
  expect((await store.readPublicRelease())?.releaseVersion).toBe(2);
});
test('legacy migration keeps personal IDs and attachments and links unique public identities',async()=>{
  const rows=records();const event=rows.find(r=>r.kind==='event')!;
  await store.saveCatalog({source:'旧资料',sheet:'演出',version:2,sha256:'a'.repeat(64),through:'2026-11-28',count:1,concerts:[
    {id:'fddm-live-0001',number:1,row:2,date:'2026-11-28',location:'上海市',kind:event.data.title!,songs:[],links:[]}]});
  await store.openConcert({id:'fddm-live-0001',name:'私人名称',date:null,city:null,venue:null},{attendedInPerson:true});
  await store.saveConcertEdit({id:'fddm-live-0001',name:'本机修正'});
  await update(release(1,rows));
  expect(await store.list()).toMatchObject([{event:{id:'fddm-live-0001',concertId:event.id,name:'私人名称'},memory:{attendedInPerson:true}}]);
  expect(await store.listConcertEdits()).toContainEqual({id:event.id,name:'本机修正'});
  const existing=await store.openConcert({id:event.id,name:'公共名称',date:null,city:null,venue:null});
  expect(existing.event.id).toBe('fddm-live-0001');expect(await store.list()).toHaveLength(1);
});

test('conditional channel checks accept 304 only with a previously installed trusted channel',async()=>{
  await update(release());let condition:string|null=null;
  const result=await updatePublicCatalog(store,()=>{},async(_input,init)=>{condition=new Headers(init?.headers).get('if-none-match');return new Response(null,{status:304});});
  expect(condition).toBe('"fixture"');expect(result.changed).toBe(false);
});
test('rejects concurrent cross-tab commits and leaves previous records intact',async()=>{
  await update(release());const saved=(await store.readPublicRelease())!;const snapshot=(await store.readCatalog())!;
  await expect(store.installPublicRelease({...saved,releaseVersion:2},snapshot,'stale-hash')).rejects.toThrow();
  expect((await store.readPublicRelease())?.releaseVersion).toBe(1);
});
test('preserves original bytes validation against duplicate JSON keys and unsupported protocol',async()=>{
  for(const text of ['{"documentType":"channel","documentType":"channel"}',JSON.stringify({...release().channel,protocolVersion:99})]){
    await expect(updatePublicCatalog(store,()=>{},async()=>new Response(text))).rejects.toThrow();
    expect(await store.readPublicRelease()).toBeUndefined();
  }
});
test('publishes tombstones without deleting linked private memories',async()=>{
 const rows=records();await update(release(1,rows));const event=rows.find(r=>r.kind==='event')!;
 await store.openConcert({id:event.id,name:'保留的旧场次',date:null,city:null,venue:null},{attendedInPerson:true});
 const next=structuredClone(rows).map(r=>r.id===event.id?{...r,revision:2,kind:'tombstone',data:{originalKind:'event',reason:'incorrect',replacedBy:null}}:r.kind==='tombstone'?{...r,revision:r.revision+1,data:{...r.data,replacedBy:null}}:r);
 await update(release(2,next));expect((await store.readCatalog())?.concerts).toHaveLength(0);
 expect(await store.list()).toMatchObject([{event:{id:event.id,name:'保留的旧场次'},memory:{attendedInPerson:true}}]);
});
