import { expect, test } from 'vitest';
import { readShareFile, shareFile } from '../src/memories/transfer';
import type { ShareContent } from '../src/memories/store';

const fragment = { id: 'a8098c1a-f86e-41da-bd1a-32acb976fac1', title: '', text: '现场', time: '2026-12-03T20:00', place: '上海', link: '' };
const content: ShareContent = { title: '媒体往返', date: '2026-12-03', location: '上海', songs: ['云烟成雨'], links: [], note: '备忘', fragments: [fragment] };
const photo = { id: crypto.randomUUID(), owner: 'owner', fragmentId: fragment.id, name: '照片.jpg', blob: new Blob(['synthetic-jpeg'], { type: 'image/jpeg' }) };

test('exports a standard binary package containing actual selected media and reads it back', async () => {
  const file = await shareFile(content, { attachments: [photo] });
  expect(await file.slice(0, 8).text()).toBe('NTIME002');
  const read = await readShareFile(file);
  expect(read.content).toMatchObject({ title: content.title, note: content.note });
  expect(read.attachments).toHaveLength(1);
  expect(await read.attachments[0].blob.text()).toBe('synthetic-jpeg');
  expect(read.manifest.contentSchemaVersion).toBe(3);
});

test('selected fragments exclude unrelated media and private notes', async () => {
  const file = await shareFile({ ...content, note: '' }, { scope: 'fragments', attachments: [photo, { ...photo, id: crypto.randomUUID(), fragmentId: 'not-selected', blob: new Blob(['secret'], { type: 'image/jpeg' }) }] });
  const read = await readShareFile(file);
  expect(read.attachments).toHaveLength(1);
  expect(read.manifest.content.private.content.memories[0]).toMatchObject({ extent: 'fragments', note: null, flags: null });
  expect(await file.text()).not.toContain('secret');
});

test('detects tampering, truncation and trailing bytes', async () => {
  const file = await shareFile(content, { attachments: [photo] });
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes[bytes.length - 33] ^= 1;
  await expect(readShareFile(new File([bytes], 'bad.nexttime'))).rejects.toThrow();
  await expect(readShareFile(new File([file.slice(0, -1)], 'short.nexttime'))).rejects.toThrow();
  await expect(readShareFile(new File([file, 'x'], 'extra.nexttime'))).rejects.toThrow();
});

test('accepts legacy PWA JSON and cancellation interrupts export', async () => {
  const read = await readShareFile(new File([JSON.stringify({ format: 'nexttime-pwa', version: 1, ...content })], 'old.nexttime'));
  expect(read.content).toEqual(content);
  const controller = new AbortController(); controller.abort();
  await expect(shareFile(content, { signal: controller.signal })).rejects.toThrow();
});

import 'fake-indexeddb/auto';
import { MemoryStore } from '../src/memories/store';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectPackage, packPackage } from '../../fddm/scripts/lib/nexttime-package.mjs';

test('fddm verifies the PWA file and package identifiers do not defeat content deduplication', async () => {
  const dir=await mkdtemp(join(tmpdir(),'pwa-archive-'));
  try {
    const a=await shareFile(content,{attachments:[photo]}), b=await shareFile(content,{attachments:[photo]});
    await writeFile(join(dir,'pwa.nexttime'),new Uint8Array(await a.arrayBuffer()));
    expect(inspectPackage(join(dir,'pwa.nexttime')).manifest.contentSchemaVersion).toBe(3);
    expect((await readShareFile(a)).signature).toBe((await readShareFile(b)).signature);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('receives multi-event public packages without changing the trusted release cursor', async () => {
  const dir=await mkdtemp(join(tmpdir(),'pwa-public-'));
  const store=new MemoryStore(`archive-${crypto.randomUUID()}`);
  try {
    const records=JSON.parse(await readFile(new URL('../../fddm/tests/fixtures/catalog.json',import.meta.url),'utf8'));
    await packPackage({records,out:join(dir,'public.nexttime')});
    const file=new File([await readFile(join(dir,'public.nexttime'))],'public.nexttime');
    const read=await readShareFile(file);
    expect(read.items.length).toBe(records.filter((r:any)=>r.kind==='event').length);
    const imported=await store.importArchive(read);
    expect(imported).toHaveLength(read.items.length);
    expect(await store.readPublicRelease()).toBeUndefined();
    expect(await store.readCatalog()).toBeUndefined();
    expect((await store.readReceivedFile(imported[0].id))?.size).toBe(file.size);
  }finally{await store.delete();await rm(dir,{recursive:true,force:true});}
});

test('persists media and original file atomically, deduplicates and reopens', async () => {
  const store=new MemoryStore(`archive-${crypto.randomUUID()}`);
  try {
    const file=await shareFile(content,{attachments:[photo]});const read=await readShareFile(file);
    expect(await store.listReceived()).toHaveLength(0);
    const [saved]=await store.importArchive(read);
    await store.importArchive(await readShareFile(await shareFile(content,{attachments:[photo]})));
    store.close();await store.open();
    expect(await store.listReceived()).toHaveLength(1);
    const media=await store.listAttachments(saved.id);
    expect(await media[0].blob.text()).toBe('synthetic-jpeg');
    expect(await (await store.readReceivedFile(saved.id))?.arrayBuffer()).toEqual(await file.arrayBuffer());
    const controller=new AbortController();controller.abort();
    await expect(store.importArchive({...read,signature:'cancelled'},controller.signal)).rejects.toThrow();
    expect(await store.listReceived()).toHaveLength(1);
  }finally{await store.delete();}
});

test('public event export preserves exact source baseline and named links without private memory', async () => {
  const records=JSON.parse(await readFile(new URL('../../fddm/tests/fixtures/catalog.json',import.meta.url),'utf8'));
  const record=records.find((r:any)=>r.kind==='event');
  const file=await shareFile(content,{scope:'public_event',attachments:[photo],publicSource:{record,records,releaseVersion:4}});
  const read=await readShareFile(file);const c=read.manifest.content.private.content;
  expect(c.publicSnapshots[0].record).toEqual(record);
  expect(c.events[0].publicRef.recordId).toBe(record.id);
  expect(c.events[0].fields.links).toEqual(record.data.links.map((l:any)=>({title:l.label,url:l.url})));
  expect(c.memories).toHaveLength(0);expect(c.assets).toHaveLength(0);expect(c.authors).toHaveLength(0);
});

test('keeps coordinate systems, video bytes, and rejects duplicate JSON keys', async () => {
  const video={...photo,id:crypto.randomUUID(),name:'回看.mp4',blob:new Blob(['synthetic-video'],{type:'video/mp4'})};
  const file=await shareFile(content,{event:{id:crypto.randomUUID(),name:content.title,date:content.date,city:'上海',venue:'场馆',point:{lat:31,lng:121,system:'GCJ-02'}},attachments:[photo,video]});
  const read=await readShareFile(file);
  expect(read.manifest.content.private.content.events[0].fields.location.coordinates.system).toBe('GCJ02');
  expect(await read.attachments.find(a=>a.name==='回看.mp4')!.blob.text()).toBe('synthetic-video');
  await expect(readShareFile(new File(['{"format":"nexttime-pwa","format":"nexttime-pwa"}'],'duplicate.nexttime'))).rejects.toThrow('Duplicate');
});

test('copying received media preserves original credit when it is exported again', async () => {
  const credit={authorId:null,objectId:crypto.randomUUID(),revisionId:null,description:'原始摄影署名',url:'https://example.com/photo'};
  const original=await readShareFile(await shareFile(content,{attachments:[{...photo,attribution:[credit]}]}));
  expect(original.attachments[0].attribution).toContainEqual(credit);
  const store=new MemoryStore(`copy-${crypto.randomUUID()}`);
  try {
    const target=await store.create({name:'自己的回忆'});const f={...original.content.fragments[0],id:crypto.randomUUID()};
    await store.saveFragment(target.event.id,f,original.attachments);
    const file=await shareFile({...content,fragments:[f]},{attachments:await store.listAttachments(target.event.id)});
    const read=await readShareFile(file);
    expect(read.manifest.content.private.content.assets[0].attribution).toContainEqual(credit);
  }finally{await store.delete();}
});

test('failed persistence rolls back archive, received rows and attachments together',async()=>{
 const store=new MemoryStore(`rollback-${crypto.randomUUID()}`);
 try {
  const read=await readShareFile(await shareFile(content,{attachments:[photo]}));
  const stop=()=>{throw Error('simulated storage failure');};store.table('attachments').hook('creating',stop);
  await expect(store.importArchive(read)).rejects.toThrow('simulated');
  expect(await store.listReceived()).toHaveLength(0);expect(await store.table('archives').count()).toBe(0);
  expect(await store.table('attachments').count()).toBe(0);
  store.table('attachments').hook('creating').unsubscribe(stop);
 }finally{await store.delete();}
});

import { gallery,png } from '../../fddm/tests/fixtures/media.mjs';
import { privateFixture,rawPackage } from '../../fddm/tests/fixtures/partitions.mjs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { privateMediaPath } from '../../fddm/scripts/lib/nexttime-partitions.mjs';

test('reads a real combined package, including public images and private pending media',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pwa-combined-'));
 try {
  const records=gallery();const image=records.find((r:any)=>r.kind==='media').data.files[0];
  const pub=join(dir,image.path);await mkdir(dirname(pub),{recursive:true});await writeFile(pub,png());
  const {partition,bytes}=privateFixture();const priv=join(dir,privateMediaPath(partition.content.assets[0].blobSha256));
  await mkdir(dirname(priv),{recursive:true});await writeFile(priv,bytes);
  const path=join(dir,'combined.nexttime');await packPackage({records,privatePartition:partition,publicMediaRoot:dir,privateMediaRoot:dir,out:path});
  const read=await readShareFile(new File([await readFile(path)],'combined.nexttime'));
  expect(read.items).toHaveLength(2);expect(read.manifest.scope).toBe('combined');
  const publicItem=read.items.find(i=>i.key.startsWith('public:'))!;
  expect(new Uint8Array(await publicItem.attachments[0].blob.arrayBuffer())).toEqual(new Uint8Array(png()));
  expect(publicItem.attachments[0].attribution?.[0].description).toBe('自创测试作者');
  expect(read.items.find(i=>!i.key.startsWith('public:'))!.attachments).toHaveLength(1);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('rejects hidden unreferenced assets even when the whole-file footer is recomputed',async()=>{
 const file=await shareFile(content,{attachments:[photo]});const read=await readShareFile(file);
 const m=structuredClone(read.manifest);m.content.private.content.memories[0].fragments[0].media=[];
 const {hash,jcs,partitionHashes}=await import('../src/memories/archive/vendor/validator.js');
 m.content.private.content.memories[0].fragments[0].coverAssetId=null;
 m.contentSha256=hash(jcs(m.content));m.partitionsSha256=partitionHashes(m.content);
 const forged=rawPackage(m,[Buffer.from(await photo.blob.arrayBuffer())]);
 await expect(readShareFile(new File([forged],'hidden.nexttime'))).rejects.toThrow('Unreferenced');
});
