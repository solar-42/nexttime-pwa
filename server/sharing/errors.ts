export class SharingError extends Error {constructor(readonly code:string,readonly status:number){super(code);}}
export const fail=(code:string,status:number):never=>{throw new SharingError(code,status);};
export async function jsonBody(request:Request,keys:string[],maximum=4096):Promise<Record<string,unknown>>{
 if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return fail('invalid_body',400);
 const reader=request.body?.getReader();if(!reader)return fail('invalid_body',400);
 let size=0;const chunks:Uint8Array[]=[];
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>maximum)return fail('body_too_large',413);chunks.push(value);}}finally{await reader.cancel();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 let body;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return fail('invalid_body',400);}
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length||keys.some(key=>!Object.hasOwn(body,key)))return fail('invalid_body',400);
 return body;
}
