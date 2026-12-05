export interface ProbeText {text:string;revision:number}
export interface TextWrite {text:string;baseRevision:number}
interface Database {prepare(sql:string):{bind(...values:unknown[]):{first<T>():Promise<T|null>}}}
export function parseTextWrite(value:unknown):TextWrite {
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid_body');
 const v=value as Record<string,unknown>;
 if(Object.keys(v).length!==2||typeof v.text!=='string'||v.text.length>10000||!Number.isSafeInteger(v.baseRevision)||Number(v.baseRevision)<0||Number(v.baseRevision)>=Number.MAX_SAFE_INTEGER)throw Error('invalid_body');
 return {text:v.text,baseRevision:v.baseRevision as number};
}
export class TextStore {
 constructor(private db:Database){}
 async read(userId:string):Promise<ProbeText>{return await this.db.prepare('SELECT text, revision FROM text_probes WHERE user_id = ?').bind(userId).first<ProbeText>()??{text:'',revision:0};}
 async write(userId:string,value:TextWrite):Promise<ProbeText|null>{
  const {text,baseRevision}=parseTextWrite(value);
  if(baseRevision===0)return this.db.prepare('INSERT INTO text_probes(user_id,text,revision) VALUES(?,?,1) ON CONFLICT(user_id) DO NOTHING RETURNING text,revision').bind(userId,text).first<ProbeText>();
  return this.db.prepare('UPDATE text_probes SET text = ?, revision = revision + 1 WHERE user_id = ? AND revision = ? RETURNING text, revision').bind(text,userId,baseRevision).first<ProbeText>();
 }
}
