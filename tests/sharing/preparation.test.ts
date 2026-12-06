import {expect,test} from 'vitest';
import {shareFile} from '../../src/memories/transfer';
import {decodeArchive} from '../../src/memories/archive/container';
import {readPublicationSource,initialSelection} from '../../src/sharing/source';
import {preparePublication,readPrepared} from '../../src/sharing/prepare';
import {confirmDraft,invalidateConsent,canExport,newDraft} from '../../src/sharing/publish-state';
async function input(){const file=await shareFile({title:'公开流程',date:'2026-12-06',location:'上海',songs:[],links:[],note:'未选秘密',fragments:[{id:crypto.randomUUID(),title:'',text:'你好现场',time:'',place:'',link:''}]});const source=await readPublicationSource(file,new AbortController().signal);const selection=initialSelection(source);selection.fragmentIds=source.archive.manifest.content.private.content.memories[0].fragments.map((f:any)=>f.id);return {source,selection};}
test('prepared preview and package use the same selected text and confirmation binds current fields',async()=>{
 const {source,selection}=await input();const draft=newDraft(source,selection);const prepared=await preparePublication(source,selection,draft.namespace,new AbortController().signal);
 expect(prepared.preview.fragments[0].text).toBe('你好现场');expect(prepared.preview.fragments[0].title).toBe('');expect(await prepared.file.text()).not.toContain('未选秘密');
 expect((await decodeArchive(prepared.file)).manifest.contentSha256).toBe(prepared.contentSha256);
 const ready={...draft,prepared,preparedSelectionHash:draft.selectionHash};expect(canExport(ready)).toBe(false);
 const yes=confirmDraft(ready);expect(canExport(yes)).toBe(true);
 expect(canExport({...yes,selection:{...selection,title:'变更'}})).toBe(false);
 expect(canExport({...yes,selection:{...selection,publisher:{...selection.publisher,publisherId:'another'}}})).toBe(false);
 expect(invalidateConsent(yes).confirmedHash).toBeNull();
 const altered={...prepared,preview:{...prepared.preview,fragments:prepared.preview.fragments.map(f=>({...f,text:'与文件不同的预览'}))}};
 await expect(readPrepared(altered,new AbortController().signal)).rejects.toThrow('不一致');
});
test('aborted preparation never returns a file and empty selection cannot be confirmed',async()=>{
 const {source,selection}=await input();await expect(preparePublication(source,selection,'x',AbortSignal.abort())).rejects.toThrow();
 expect(()=>confirmDraft(newDraft(source,selection))).toThrow();
});
