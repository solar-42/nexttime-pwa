import type {Env} from './types';
const root='https://github.com/solar-42/fddm/releases/';
const baseHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','Vary':'Origin, Sec-Fetch-Site'};
const error=(status:number,code:string,retry?:string)=>Response.json({error:code},{status,headers:{...baseHeaders,...(retry?{'Retry-After':retry}:{})}});
function target(path:string){
  if(path==='/api/catalog/latest.json')return {url:root+'latest/download/latest.json',max:16*1024,type:'application/json'};
  const match=/^\/api\/catalog\/releases\/([1-9][0-9]*)\/(manifest\.json|snapshot\.ndjson\.gz|delta-from-[1-9][0-9]*\.ndjson\.gz)$/.exec(path);
  if(!match||!Number.isSafeInteger(Number(match[1])))return null;
  return {url:root+`download/catalog-r${match[1]}/${match[2]}`,max:match[2]==='manifest.json'?256*1024:32*1024*1024,type:match[2].endsWith('.gz')?'application/gzip':'application/json'};
}
function approvedRedirect(url:URL,initial:string){
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash)return false;
  if(url.hostname==='release-assets.githubusercontent.com')return url.pathname.startsWith('/github-production-release-asset/');
  if(url.origin!=='https://github.com'||url.search)return false;
  if(initial.endsWith('/latest/download/latest.json'))return /^\/solar-42\/fddm\/releases\/download\/catalog-r[1-9][0-9]*\/latest\.json$/.test(url.pathname);
  return url.href===initial;
}
async function read(body:ReadableStream<Uint8Array>|null,max:number){
  if(!body)throw Error();const reader=body.getReader();let size=0;const chunks:Uint8Array[]=[];
  try{while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error();chunks.push(value);}
    const out=new Uint8Array(size);let offset=0;for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.length;}return out;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function handleCatalogRelay(request:Request,env:Env):Promise<Response>{
  if(request.method!=='GET')return error(405,'method_not_allowed');
  const url=new URL(request.url),source=target(url.pathname);if(!source||url.search)return error(400,'invalid_catalog_path');
  const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
  if(!env.APP_ORIGIN||url.origin!==env.APP_ORIGIN||(origin&&origin!==env.APP_ORIGIN)||(site&&!['same-origin','none'].includes(site)))return error(403,'origin_rejected');
  if(!env.CATALOG_RATE_LIMITER)return error(503,'catalog_unavailable');
  const address=request.headers.get('CF-Connecting-IP');
  const key=address&&/^[a-f0-9:.]{1,45}$/i.test(address)?address:'unknown';
  if(!(await env.CATALOG_RATE_LIMITER.limit({key:`catalog:${key}`})).success)return error(429,'rate_limited','60');
  const headers=new Headers({'Accept':'application/octet-stream','Accept-Encoding':'identity','User-Agent':'NextTime-Public-Catalog'});
  const etag=request.headers.get('if-none-match');if(etag&&etag.length<=256&&/^(?:W\/)?"[^"\r\n]+"$/.test(etag))headers.set('If-None-Match',etag);
  try{
    const signal=AbortSignal.timeout(20000);let next=source.url;let upstream:Response|undefined;
    for(let hop=0;hop<5;hop++){
      upstream=await fetch(next,{headers,redirect:'manual',signal,cache:'no-store'});
      if(upstream.status<300||upstream.status>=400||upstream.status===304)break;
      const location=upstream.headers.get('location');await upstream.body?.cancel();
      if(!location)throw Error();const destination=new URL(location,next);if(!approvedRedirect(destination,source.url))throw Error();next=destination.href;upstream=undefined;
    }
    if(!upstream)throw Error();
    const resultHeaders=new Headers({...baseHeaders,'Content-Type':source.type,'Cache-Control':url.pathname.endsWith('/latest.json')?'no-cache, no-transform':'public, max-age=3600, no-transform'});
    const upstreamETag=upstream.headers.get('etag');if(upstreamETag&&upstreamETag.length<=256)resultHeaders.set('ETag',upstreamETag);
    if(upstream.status===304&&etag)return new Response(null,{status:304,headers:resultHeaders});
    if(!upstream.ok){await upstream.body?.cancel();const retry=upstream.headers.get('retry-after');return error([404,410,429].includes(upstream.status)?upstream.status:502,'catalog_source_unavailable',retry&&/^\d{1,6}$/.test(retry)?retry:undefined);}
    const bytes=await read(upstream.body,source.max);resultHeaders.set('Content-Length',String(bytes.length));
    return new Response(bytes as BodyInit,{headers:resultHeaders});
  }catch{return error(502,'catalog_download_failed');}
}
