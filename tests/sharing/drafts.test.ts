import 'fake-indexeddb/auto';
import {expect,test} from 'vitest';
import {SharingDraftStore} from '../../src/sharing/draft-store';
import {newDraft} from '../../src/sharing/publish-state';
import {readPublicationSource,initialSelection} from '../../src/sharing/source';
import {shareFile} from '../../src/memories/transfer';
test('draft survives reopening, source is checked and deletion removes associated bytes',async()=>{
 const file=await shareFile({title:'草稿',date:null,location:'',songs:[],links:[],note:'本机备忘',fragments:[]});const source=await readPublicationSource(file,new AbortController().signal);
 const draft=newDraft(source,initialSelection(source));let db=new SharingDraftStore();await db.save(draft,file);db.close();db=new SharingDraftStore();
 expect((await db.list())[0].selection.title).toBe('草稿');expect((await db.list())[0]).not.toHaveProperty('prepared');expect((await db.load(draft.id))?.sourceSha256).toBe(source.sourceSha256);
 const restored=await db.source(draft.id,new AbortController().signal);expect(restored.sourceSha256).toBe(source.sourceSha256);
 await db.sources.delete(draft.id);await expect(db.source(draft.id,new AbortController().signal)).rejects.toThrow('源文件缺失');
 await expect(db.save(draft,new File(['wrong'],'wrong.nexttime'))).rejects.toThrow();
 await db.save(draft,file);expect((await db.source(draft.id,new AbortController().signal)).sourceSha256).toBe(source.sourceSha256);
 await db.remove(draft.id);expect(await db.list()).toEqual([]);await expect(db.source(draft.id,new AbortController().signal)).rejects.toThrow();await db.delete();
});

test('quota failure preserves previous draft and cancellation does not overwrite it',async()=>{
 const file=await shareFile({title:'原草稿',date:null,location:'',songs:[],links:[],note:'',fragments:[]});const source=await readPublicationSource(file,new AbortController().signal);const draft=newDraft(source,initialSelection(source));const db=new SharingDraftStore();await db.save(draft,file);
 const hook=()=>{throw new DOMException('full','QuotaExceededError');};db.drafts.hook('updating',hook);
 await expect(db.save({...draft,selection:{...draft.selection,title:'未保存'}})).rejects.toThrow('未保存');
 db.drafts.hook('updating').unsubscribe(hook);expect((await db.load(draft.id))?.selection.title).toBe('原草稿');
 await expect(db.save({...draft,selection:{...draft.selection,title:'已取消'}},undefined,AbortSignal.abort())).rejects.toThrow();
 expect((await db.load(draft.id))?.selection.title).toBe('原草稿');await db.delete();
});
