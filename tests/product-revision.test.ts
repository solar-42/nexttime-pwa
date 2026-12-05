// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { createApp, nextTick } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import AppSession from '../src/memories/AppSession.vue';
import { MemoryStore } from '../src/memories/store';
let unmount: (()=>void) | undefined;
const settle = async () => { for(let i=0;i<12;i++){await new Promise(resolve=>setTimeout(resolve,0));await nextTick();} };
function click(root:HTMLElement, text:string){const button=[...root.querySelectorAll('button')].find(b=>b.textContent?.trim()===text);expect(button).toBeDefined();button!.click();}
function route(hash:string){location.hash=hash;window.dispatchEvent(new Event('hashchange'));}
beforeEach(()=>{
  localStorage.clear();sessionStorage.clear();route('#memories');
  vi.stubGlobal('__PWA_VERSION__','test');
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}});
  vi.stubGlobal('BroadcastChannel',class {addEventListener(){} postMessage(){} close(){}});
  vi.stubGlobal('caches',{keys:async()=>[],delete:async()=>true});
});
afterEach(async()=>{unmount?.();unmount=undefined;await new MemoryStore().delete();vi.unstubAllGlobals();});
async function mount(){const root=document.createElement('div');document.body.append(root);const app=createApp(AppSession);app.mount(root);unmount=()=>{app.unmount();root.remove();};await settle();return root;}

test('saves untitled fragments without a heading and explains where deleted memories can be restored',async()=>{
 const db=new MemoryStore();const saved=await db.create({name:'片段测试'});db.close();
 const root=await mount();route(`#memory/${saved.event.id}`);await settle();click(root,'加片段');await settle();
 expect(root.textContent).toContain('720p 本机回看副本');
 const editor=root.querySelector('form.editor')!;
 const text=editor.querySelector('textarea')!;text.value='没有标题的现场';text.dispatchEvent(new Event('input',{bubbles:true}));
 editor.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await settle();
 expect(root.querySelector('.timeline h3')).toBeNull();expect(root.textContent).toContain('没有标题的现场');
 const check=new MemoryStore();expect((await check.list())[0].memory.fragments?.[0].title).toBe('');check.close();
 const confirmation=vi.fn(()=>false);vi.stubGlobal('confirm',confirmation);
 click(root,'删除这场回忆');await settle();expect(confirmation).toHaveBeenCalledWith(expect.stringContaining('设置 → 最近删除'));
 expect(confirmation).toHaveBeenCalledWith(expect.stringContaining('30 天'));
});

test('settings exposes trash, restores a memory and requires explicit permanent deletion confirmation',async()=>{
 const db=new MemoryStore();const saved=await db.create({name:'回收区的测试回忆',note:'保留笔记'});await db.trash(saved.event.id);db.close();
 const root=await mount();route('#settings');await settle();
 expect(root.textContent).not.toContain('地图测试');expect(root.querySelector('a[href="#trash"]')).not.toBeNull();
 route('#trash');await settle();click(root,'恢复');await settle();
 let check=new MemoryStore();expect((await check.list())[0].memory.note).toBe('保留笔记');await check.trash(saved.event.id);check.close();
 unmount?.();unmount=undefined;const again=await mount();route('#trash');await settle();
 click(again,'彻底删除');await settle();expect(again.querySelector('dialog[open]')?.textContent).toContain('无法恢复');
 (again.querySelector('dialog[open]')!.querySelector('button[autofocus]') as HTMLButtonElement).click();await settle();
 check=new MemoryStore();expect(await check.listTrash()).toHaveLength(1);check.close();
 click(again,'彻底删除');await settle();click(again,'确认彻底删除');await settle();
 check=new MemoryStore();expect(await check.listTrash()).toHaveLength(0);check.close();
});

test('reset cancellation preserves data, confirmation unmounts the app before clearing and displays completion',async()=>{
 const db=new MemoryStore();await db.create({name:'重置测试回忆',note:'私人的笔记'});db.close();
 const root=await mount();route('#settings');await settle();
 click(root,'重置应用');await settle();
 expect(root.querySelector('dialog[open]')?.textContent).toContain('30 天恢复区');
 (root.querySelector('dialog[open]')!.querySelector('button[autofocus]') as HTMLButtonElement).click();await settle();
 const check=new MemoryStore();expect(await check.list()).toHaveLength(1);check.close();
 click(root,'重置应用');await settle();click(root,'清除全部本地数据');await settle();
 expect(root.textContent).toContain('应用已重置');expect(root.querySelector('.product')).toBeNull();
 expect((await indexedDB.databases()).map(db=>db.name)).not.toContain('nexttime-pwa-memories');
 expect(localStorage.length).toBe(0);
});

test('memory photo opens fullscreen and closing or navigating preserves the stored attachment',async()=>{
 vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:memory-photo');
 vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
 const db=new MemoryStore();const saved=await db.create({name:'看照片的回忆'});
 await db.saveFragment(saved.event.id,{id:'photo-fragment',title:'',text:'现场照片',time:'',place:'',link:''},[{name:'舞台.jpg',blob:new Blob(['photo'],{type:'image/jpeg'})}]);db.close();
 const root=await mount();route(`#memory/${saved.event.id}`);await settle();
 const thumbnail=root.querySelector<HTMLButtonElement>('button[aria-label="全屏查看 舞台.jpg"]');expect(thumbnail).not.toBeNull();
 thumbnail!.click();await settle();expect(root.querySelector('dialog.photo-viewer[open]')?.textContent).toContain('系统分享');
 click(root.querySelector<HTMLElement>('.photo-viewer')!,'关闭');await settle();
 expect(root.querySelector('dialog.photo-viewer[open]')).toBeNull();expect(root.textContent).toContain('现场照片');
 thumbnail!.click();await settle();route('#memories');await settle();expect(root.querySelector('dialog.photo-viewer[open]')).toBeNull();
 const check=new MemoryStore();expect(await check.listAttachments(saved.event.id)).toHaveLength(1);check.close();vi.restoreAllMocks();
});

test('import preview can be cancelled without saving; confirmation opens received content',async()=>{
 const root=await mount();route('#settings');await settle();
 const input=root.querySelector<HTMLInputElement>('input[accept=".nexttime,.json"]')!;
 const legacy={format:'nexttime-pwa',version:1,title:'导入确认测试',date:null,location:'',songs:[],links:[],note:'预览时不保存',fragments:[]};
 const file=new File([JSON.stringify(legacy)],'old.nexttime',{type:'application/json'});
 // Exercise a slow first file read instead of assuming a fixed number of event-loop turns.
 const readText=file.text.bind(file);
 vi.spyOn(file,'text').mockImplementationOnce(async()=>{await new Promise(resolve=>setTimeout(resolve,900));return readText();});
 Object.defineProperty(input,'files',{value:[file],configurable:true});input.dispatchEvent(new Event('change',{bubbles:true}));
 await settle();
 // File I/O and cold schema loading can outlast a fixed number of settle() calls.
 await vi.waitFor(()=>expect(root.querySelector('.archive-preview[open]')?.textContent).toContain('旧版 PWA'),{timeout:4000,interval:20});
 const db=new MemoryStore();expect(await db.listReceived()).toHaveLength(0);
 click(root.querySelector<HTMLElement>('.archive-preview')!,'取消');await settle();expect(await db.listReceived()).toHaveLength(0);
 input.dispatchEvent(new Event('change',{bubbles:true}));
 await vi.waitFor(()=>expect(root.querySelector('.archive-preview[open]')).not.toBeNull(),{timeout:4000,interval:20});
 click(root.querySelector<HTMLElement>('.archive-preview')!,'确认导入');
 await vi.waitFor(async()=>expect(await db.listReceived()).toHaveLength(1),{timeout:4000,interval:20});
 await vi.waitFor(()=>expect(root.textContent).toContain('预览时不保存'),{timeout:4000,interval:20});
 expect(root.textContent).toContain('预览时不保存');expect(root.textContent).not.toContain('找不到这条记录');db.close();
});

test('export preparation catches storage errors and releases the busy state',async()=>{
 const db=new MemoryStore();const saved=await db.create({name:'导出错误测试'});db.close();
 const root=await mount();route(`#memory/${saved.event.id}`);await settle();
 const read=vi.spyOn(MemoryStore.prototype,'listAttachments').mockRejectedValueOnce(new Error('无法读取本机素材，请重试。'));
 try {
  click(root,'分享整场回忆');await settle();
  expect(root.textContent).toContain('无法读取本机素材，请重试。');
  expect(root.querySelector('[aria-label="文件处理进度"]')).toBeNull();
  const button=[...root.querySelectorAll('button')].find(b=>b.textContent?.trim()==='分享整场回忆')!;
  expect(button.disabled).toBe(false);
 } finally {read.mockRestore();}
});
