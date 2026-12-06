import type {SharingDatabase} from './types';
export interface ShareHead {id:string;ownerId:string;state:'draft'|'published'|'withdrawn'|'removed'|'deleting'|'deleted';currentRevision:number|null;controlVersion:number;firstPublishedAt:number|null}
export class SharingRepository {
 constructor(private db:SharingDatabase){}
 getHead(id:string){return this.db.prepare('SELECT id, owner_id AS ownerId, state, current_revision AS currentRevision, control_version AS controlVersion, first_published_at AS firstPublishedAt FROM shares WHERE id=?').bind(id).first<ShareHead>();}
 async reserve(input:{ownerId:string;uploadId:string;bytes:number;idempotencyKey:string}):Promise<boolean>{
  if(!Number.isSafeInteger(input.bytes)||input.bytes<=0)throw Error('invalid_reservation');
  try{const result=await this.db.prepare('INSERT INTO quota_ledger(id,owner_id,idempotency_key,reserved_bytes,created_at) VALUES(?,?,?,?,?)').bind(input.uploadId,input.ownerId,input.idempotencyKey,input.bytes,Math.floor(Date.now()/1000)).run();if(!result.success||result.meta.changes!==1)throw Error('reservation_write_failed');return true;}
  catch(error){const existing=await this.db.prepare('SELECT id,reserved_bytes,charged_bytes,state FROM quota_ledger WHERE owner_id=? AND idempotency_key=?').bind(input.ownerId,input.idempotencyKey).first<{id:string;reserved_bytes:number;charged_bytes:number;state:string}>();if(existing)return existing.id===input.uploadId&&existing.reserved_bytes+existing.charged_bytes===input.bytes&&existing.state==='active';if(/quota_exceeded|UNIQUE constraint failed/i.test(String(error)))return false;throw error;}
 }
}
