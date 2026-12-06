// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import {createApp,nextTick} from 'vue';
import {test,expect,vi} from 'vitest';
import PublicationComposer from '../../src/sharing/PublicationComposer.vue';
import {SharingDraftStore} from '../../src/sharing/draft-store';
import {newDraft} from '../../src/sharing/publish-state';
import {readPublicationSource,initialSelection} from '../../src/sharing/source';
import {shareFile} from '../../src/memories/transfer';
test('missing source can be reattached only with the original file',async()=>{
 const file=await shareFile({title:'恢复草稿',date:null,location:'',songs:[],links:[],note:'',fragments:[]});const source=await readPublicationSource(file,new AbortController().signal);const db=new SharingDraftStore();const draft=newDraft(source,initialSelection(source));await db.save(draft);db.close();
 const root=document.createElement('div');document.body.append(root);const app=createApp(PublicationComposer);app.mount(root);
 try{await vi.waitFor(()=>expect(root.textContent).toContain('继续编辑'));[...root.querySelectorAll('button')].find(b=>b.textContent==='继续编辑')!.click();await vi.waitFor(()=>expect(root.textContent).toContain('重新选择原文件'));
 const input=[...root.querySelectorAll<HTMLInputElement>('input[type=file]')].find(i=>i.parentElement!.textContent!.includes('重新选择原文件'))!;
 Object.defineProperty(input,'files',{value:[new File(['wrong'],'wrong.nexttime')],configurable:true});input.dispatchEvent(new Event('change'));await vi.waitFor(()=>expect(root.textContent).toContain('不匹配'));
 Object.defineProperty(input,'files',{value:[file],configurable:true});input.dispatchEvent(new Event('change'));await vi.waitFor(()=>expect(root.textContent).toContain('原文件已重新关联'));expect(root.querySelector('form')).not.toBeNull();
 }finally{app.unmount();root.remove();await new SharingDraftStore().delete();}
});
test('external file starts unselected, preview is literal text, confirmation is cleared by editing',async()=>{
 const root=document.createElement('div');document.body.append(root);const app=createApp(PublicationComposer);app.mount(root);await nextTick();
 try{
 const input=root.querySelector<HTMLInputElement>('input[type=file]')!;
 const legacy={format:'nexttime-pwa',version:1,title:'合成回忆',date:null,location:'上海',songs:[],links:[],note:'秘密备忘',fragments:[{id:crypto.randomUUID(),title:'',text:'<img src=x onerror=alert(1)>',time:'',place:'私密地点',link:''}]};
 Object.defineProperty(input,'files',{value:[new File([JSON.stringify(legacy)],'sample.nexttime')],configurable:true});input.dispatchEvent(new Event('change'));
 await vi.waitFor(()=>expect(root.querySelector('[data-fragment]')).not.toBeNull());
 const select=root.querySelector<HTMLInputElement>('[data-fragment]')!;expect(select.checked).toBe(false);select.click();await nextTick();
 const button=(label:string)=>{const b=[...root.querySelectorAll('button')].find(b=>b.textContent?.trim()===label);expect(b).toBeDefined();return b!;};
 button('准备公开预览').click();await vi.waitFor(()=>expect(root.querySelector('.share-reader')).not.toBeNull());
 expect(root.querySelector('.share-reader')?.textContent).toContain('<img src=x onerror=alert(1)>');expect(root.querySelector('.share-reader img')).toBeNull();
 expect(root.querySelector('.share-reader')?.textContent).not.toContain('秘密备忘');expect(root.querySelector('.share-reader')?.textContent).not.toContain('私密地点');
 expect(button('下载公开副本').disabled).toBe(true);root.querySelector<HTMLInputElement>('[data-consent]')!.click();await nextTick();expect(button('下载公开副本').disabled).toBe(false);
 button('返回修改').click();await nextTick();expect(root.querySelector('[data-consent]')).toBeNull();expect(root.querySelector('.share-reader')).toBeNull();
 }finally{app.unmount();root.remove();await new SharingDraftStore().delete();}
});

import {prepareMedia} from '../../src/sharing/media/client';
test('cancel and timeout terminate the media worker and cannot produce a result',async()=>{
 vi.useFakeTimers();const terminate=vi.fn();let worker:any;
 vi.stubGlobal('Worker',class {onmessage:any;onerror:any;terminate=terminate;postMessage(){}constructor(){worker=this;}});
 try{
 const controller=new AbortController();const result=prepareMedia({assetId:'x',blob:new Blob(),kind:'photo'},{signal:controller.signal});const rejection=expect(result).rejects.toThrow('已取消');controller.abort();await rejection;expect(terminate).toHaveBeenCalledTimes(1);
 const timeout=prepareMedia({assetId:'x',blob:new Blob(),kind:'photo'},{signal:new AbortController().signal});const timed=expect(timeout).rejects.toThrow('超时');await vi.advanceTimersByTimeAsync(30001);await timed;expect(terminate).toHaveBeenCalledTimes(2);
 }finally{vi.useRealTimers();vi.unstubAllGlobals();}
});
