import Dexie, {type Table} from 'dexie';
export interface Version {id:string; revision:string; value:Record<string,unknown>; deleted:boolean;}
interface Row extends Version {account:string; base?:string;}
export class LabStore extends Dexie {
 objects!:Table<Row,[string,string]>;
 outbox!:Table<Row,[string,string]>;
 conflicts!:Table<{key:string;account:string;local:Row;remote:Version},string>;
 cursors!:Table<{account:string;token:string},string>;
 constructor(name='nexttime-pwa-validation-v1'){super(name);this.version(1).stores({objects:'[account+id],account',outbox:'[account+id],account',conflicts:'key,account',cursors:'account'});}
 read(account:string,id:string){return this.objects.get([account,id]);}
 pending(account:string){return this.outbox.where('account').equals(account).toArray();}
 async edit(account:string,id:string,value:Record<string,unknown>,deleted=false){
  if(!account||!id)throw Error('Missing identity');
  return this.transaction('rw',this.objects,this.outbox,async()=>{const old=await this.read(account,id);const row:Row={account,id,value:structuredClone(value),deleted,revision:crypto.randomUUID(),base:old?.base};await this.objects.put(row);await this.outbox.put(row);return row;});
 }
 async ack(account:string,id:string,revision:string){await this.transaction('rw',this.objects,this.outbox,async()=>{const job=await this.outbox.get([account,id]);const row=await this.read(account,id);if(job?.revision===revision)await this.outbox.delete([account,id]);if(row?.revision===revision)await this.objects.update([account,id],{base:revision});});}
 async applyPage(account:string,page:Version[],token:string){await this.transaction('rw',this.objects,this.outbox,this.conflicts,this.cursors,async()=>{
  for(const remote of page){if(!remote.id||!remote.revision||typeof remote.deleted!=='boolean')throw Error('Invalid record');const local=await this.read(account,remote.id);const pending=await this.outbox.get([account,remote.id]);if(pending&&local&&local.revision!==remote.revision){await this.conflicts.put({key:JSON.stringify([account,remote.id,remote.revision]),account,local,remote});}else{await this.objects.put({...remote,account,base:remote.revision});if(pending?.revision===remote.revision)await this.outbox.delete([account,remote.id]);}}
  await this.cursors.put({account,token});
 });}
 async remove(account:string,id:string){const old=await this.read(account,id);if(!old)throw Error('Missing record');return this.edit(account,id,old.value,true);}
 async restore(account:string,id:string){const old=await this.read(account,id);if(!old?.deleted)throw Error('Not deleted');return this.edit(account,id,old.value,false);}
}
