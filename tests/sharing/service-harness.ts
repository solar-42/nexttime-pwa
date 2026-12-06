import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handleSharing} from '../../server/sharing/router';
import {emailLookup} from '../../server/sharing/crypto';
import type {SharingEnv,SharingDatabase,SharingStatement,SharingResult} from '../../server/sharing/types';
export function createServiceHarness(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON');
 for(const name of readdirSync('sharing-migrations').filter(n=>n.endsWith('.sql')).sort())sqlite.exec(readFileSync(`sharing-migrations/${name}`,'utf8'));
 class Statement implements SharingStatement {
  constructor(readonly sql:string,readonly values:any[]=[]){ }
  bind(...values:unknown[]){return new Statement(this.sql,values);}
  execute():SharingResult<any>{const stmt=sqlite.prepare(this.sql);if(stmt.columns().length)return {success:true,results:stmt.all(...this.values),meta:{changes:0}};return {success:true,results:[],meta:{changes:Number(stmt.run(...this.values).changes)}};}
  async first<T>(){return (sqlite.prepare(this.sql).get(...this.values)??null) as T|null;}
  async all<T>(){return this.execute() as SharingResult<T>;}
  async run<T>(){return this.execute() as SharingResult<T>;}
 }
 const db:SharingDatabase={prepare:sql=>new Statement(sql),async batch<T>(statements:SharingStatement[]){sqlite.exec('BEGIN');try{const result=statements.map(s=>(s as Statement).execute());sqlite.exec('COMMIT');return result as SharingResult<T>[];}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 let now=1796536800;const mail:{to:string;code:string;idempotencyKey:string}[]=[];let mailFails=false;
 const objects=new Map<string,Uint8Array>();const media={async put(key:string,value:any){objects.set(key,value instanceof Uint8Array||value instanceof ArrayBuffer?new Uint8Array(value):new Uint8Array(await value.arrayBuffer()));},async get(key:string){const value=objects.get(key);return value?new Blob([value]):null;},async delete(key:string|string[]){for(const item of Array.isArray(key)?key:[key])objects.delete(item);}};
 const env:SharingEnv={SHARING_DB:db,SHARING_MEDIA:media,APP_ORIGIN:'https://nexttime.test',SHARING_AUTH_KEY:'test-auth-only-'.repeat(4),SHARING_EMAIL_KEY:'test-email-only-'.repeat(4),SHARING_PUBLISHER_AUTH_ENABLED:'true',SHARING_DAILY_EMAILS:'100',RESEND_API_KEY:'test-adapter-never-network',MAIL_FROM:'login@nexttime.test'};
 const dependencies={now:()=>now,mail:{async sendCode(input:{to:string;code:string;idempotencyKey:string}){if(mailFails)throw Error('simulated delivery failure');mail.push(input);}}};
 return {env,sqlite,db,mail,objects,advanceTime:(seconds:number)=>{now+=seconds;},failMail:()=>{mailFails=true;},close:()=>sqlite.close(),
  async invite(email:string){const lookup=await emailLookup(env,email);await db.prepare('INSERT INTO publisher_invites(id,email_lookup,created_at) VALUES(?,?,?)').bind(crypto.randomUUID(),lookup,now).run();},
  async request(path:string,init:RequestInit={}){return (await handleSharing(new Request(env.APP_ORIGIN+path,init),env,dependencies))??new Response('Not found',{status:404});},
  async post(path:string,body:unknown,headers:Record<string,string>={}){return this.request(path,{method:'POST',headers:{Origin:env.APP_ORIGIN!,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});},
  async login(email='fan@example.test'){await this.invite(email);const challenge=await this.post('/api/publisher/auth/challenges',{email});const {challengeId}=await challenge.json() as any;const r=await this.post('/api/publisher/auth/verify',{challengeId,code:mail.at(-1)!.code});return {response:r,cookie:r.headers.get('set-cookie')!.split(';')[0],...(await r.json() as any)};}
 };
}
