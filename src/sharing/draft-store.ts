import Dexie,{type Table} from 'dexie';
import type {PublishDraft} from './publish-state';
import {readPublicationSource} from './source';
import {digestBlob} from '../memories/archive/container';
import {storeSourceFile,readSourceFile,removeSourceFile,type SourceRow} from './source-storage';
export type DraftSummary=Pick<PublishDraft,'id'|'updatedAt'>&{selection:Pick<PublishDraft['selection'],'title'>};
const summary=(draft:PublishDraft):DraftSummary=>({id:draft.id,updatedAt:draft.updatedAt,selection:{title:draft.selection.title}});
/** IDB commits the source pointer with its draft; OPFS writes use fresh immutable files. */
export class SharingDraftStore extends Dexie {
 drafts!:Table<PublishDraft,string>;sources!:Table<SourceRow,string>;summaries!:Table<DraftSummary,string>;
 constructor(){super('nexttime-pwa-sharing-drafts');this.version(1).stores({drafts:'id,updatedAt',sources:'id'});this.version(2).stores({drafts:'id,updatedAt',sources:'id',summaries:'id,updatedAt'}).upgrade(async tx=>{for(const id of await tx.table('drafts').toCollection().primaryKeys()){const d=await tx.table('drafts').get(id);await tx.table('summaries').put(summary(d));}});}
 async save(draft:PublishDraft,file?:File,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(file&&await digestBlob(file,{signal})!==draft.sourceSha256)throw Error('重新选择的源文件不匹配这份草稿。');
  const next=file?await storeSourceFile(draft.id,file,signal??new AbortController().signal):undefined;let previous:SourceRow|undefined;
  try{await this.transaction('rw',this.drafts,this.sources,this.summaries,async()=>{signal?.throwIfAborted();if(next){previous=await this.sources.get(draft.id);await this.sources.put(next);}signal?.throwIfAborted();await this.drafts.put(draft);await this.summaries.put(summary(draft));signal?.throwIfAborted();});}
  catch{if(next)await removeSourceFile(next).catch(()=>{});signal?.throwIfAborted();throw Error('本机空间不足或无法写入；本次草稿未保存，之前保存的草稿保持不变。请保留原文件。');}
  if(previous)try{await removeSourceFile(previous);}catch{return '草稿已保存，但旧暂存文件未清理；可在设置中重置本机数据时清除。';}
 }
 list(){return this.summaries.orderBy('updatedAt').reverse().toArray();}
 load(id:string){return this.drafts.get(id);}
 async source(id:string,signal:AbortSignal){const [draft,row]=await Promise.all([this.drafts.get(id),this.sources.get(id)]);if(!draft||!row)throw Error('草稿源文件缺失，请重新选择原来的同一文件。');const result=await readPublicationSource(new File([await readSourceFile(row)],row.name),signal);if(result.sourceSha256!==draft.sourceSha256)throw Error('草稿源文件校验失败，请重新选择原文件。');return result;}
 async remove(id:string){let row:SourceRow|undefined;await this.transaction('rw',this.drafts,this.sources,this.summaries,async()=>{row=await this.sources.get(id);await this.drafts.delete(id);await this.sources.delete(id);await this.summaries.delete(id);});if(row)try{await removeSourceFile(row);}catch{return '草稿已删除，但暂存文件未清理；可在设置中重置本机数据时清除。';}}
}
