// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, expect, test, vi } from 'vitest';
import { MemoryStore } from '../src/memories/store';
import { resetLocalData } from '../src/storage/reset';
import { catalog } from '../src/memories/catalog';
import {SharingDraftStore} from '../src/sharing/draft-store';
afterEach(() => vi.unstubAllGlobals());
test('reset removes private media, public catalog, preferences, caches and OPFS files', async () => {
  const store = new MemoryStore();
  const { event } = await store.create({name:'测试回忆'});
  await store.saveFragment(event.id, {id:'f',title:'视频',text:'',time:'',place:'',link:''}, [{name:'v.mp4',blob:new Blob(['media'])}]);
  await store.saveCatalog({...catalog,version:1}); store.close();
  localStorage.setItem('nexttime-memories-settings','private profile'); sessionStorage.setItem('draft','private');
  const files = new Set(['nexttime-memory-transcode','probe']); const cacheNames = new Set(['workbox-precache','nexttime-old']);
  let registered = true;
  vi.stubGlobal('caches', {keys:async()=>[...cacheNames],delete:async(key:string)=>cacheNames.delete(key)});
  vi.stubGlobal('navigator', {storage:{getDirectory:async()=>({async *keys(){yield* files;},removeEntry:async(key:string)=>{files.delete(key);}})},serviceWorker:{getRegistrations:async()=>[{unregister:async()=>{registered=false;return true;}}]}});
  await resetLocalData();
  const reopened = new MemoryStore();
  expect(await reopened.list()).toEqual([]); expect(await reopened.readCatalog()).toBeUndefined();
  expect(await reopened.listAttachments(event.id)).toEqual([]);
  expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  expect([...files]).toEqual([]);expect([...cacheNames]).toEqual([]);expect(registered).toBe(false);
  await reopened.delete();
});
test('reset fallback removes sharing drafts when database enumeration is unavailable',async()=>{
 const db=new SharingDraftStore();await db.sources.put({id:'saved',name:'saved.nexttime',blob:new Blob(['local'])});db.close();
 const original=indexedDB.databases;Object.defineProperty(indexedDB,'databases',{value:undefined,configurable:true});
 vi.stubGlobal('navigator',{});
 try{await resetLocalData();const fresh=new SharingDraftStore();expect(await fresh.sources.count()).toBe(0);await fresh.delete();}
 finally{Object.defineProperty(indexedDB,'databases',{value:original,configurable:true});}
});
test('reset reports inaccessible storage instead of claiming complete erasure', async()=>{
  vi.stubGlobal('navigator',{storage:{getDirectory:async()=>{throw new DOMException('denied','SecurityError');}}});
  await expect(resetLocalData()).rejects.toThrow();
});
