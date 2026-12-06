import type {SharingDatabase,SharingEnv} from './types';
import {emailLookup} from './crypto';
export type OperatorAction={action:'invite'|'revoke';email:string}|{action:'role';publisherId:string;role:'publisher'|'reviewer'|'admin'};
export interface OperatorStatement {sql:string;values:(string|number|null)[]}
/** Operator-only plans. No HTTP route imports or exposes these mutations. */
export async function operatorPlan(env:SharingEnv,input:OperatorAction,now:number):Promise<OperatorStatement[]>{
 if(input.action==='role'){
  if(!/^[a-f0-9-]{36}$/.test(input.publisherId)||!['publisher','reviewer','admin'].includes(input.role))throw Error('invalid_operator_target');
  return [
   {sql:"INSERT INTO publisher_operator_events(id,subject_id,action,role,created_at) VALUES(?,?,'role',?,?)",values:[crypto.randomUUID(),input.publisherId,input.role,now]},
   {sql:'UPDATE publishers SET role=?,updated_at=? WHERE id=?',values:[input.role,now,input.publisherId]},
  ];
 }
 const lookup=await emailLookup(env,input.email);
 const change:OperatorStatement=input.action==='invite'
  ?{sql:"INSERT INTO publisher_invites(id,email_lookup,state,created_at) VALUES(?,?,'active',?) ON CONFLICT(email_lookup) DO UPDATE SET state='active',revoked_at=NULL,expires_at=NULL",values:[crypto.randomUUID(),lookup,now]}
  :{sql:"UPDATE publisher_invites SET state='revoked',revoked_at=? WHERE email_lookup=?",values:[now,lookup]};
 return [change,{sql:"INSERT INTO publisher_operator_events(id,subject_id,action,created_at) VALUES(?,COALESCE((SELECT id FROM publisher_invites WHERE email_lookup=?),'missing'),?,?)",values:[crypto.randomUUID(),lookup,input.action,now]}];
}
export async function applyOperatorPlan(db:SharingDatabase,plan:OperatorStatement[]){const result=await db.batch(plan.map(item=>db.prepare(item.sql).bind(...item.values)));if(result.some(r=>!r.success||r.meta.changes!==1))throw Error('operator_target_missing');}
