import type {SharingEnv} from './types';
import {sharingCapabilities} from './config';
import {handlePublisher,type AuthDependencies} from './auth';
import {SharingError} from './errors';
import {UploadService} from './uploads';
async function handleUploads(request:Request,env:SharingEnv,deps:AuthDependencies){
 const path=new URL(request.url).pathname;if(!path.startsWith('/api/share-uploads'))return null;
 const match=/^\/api\/share-uploads(?:\/([a-f0-9-]{36})(?:\/(complete|cancel)|\/parts\/(\d+))?)?$/.exec(path);if(!match)throw new SharingError('not_found',404);
 const [,id,action,part]=match;const method=!id||action?'POST':part!==undefined?'PUT':'GET';if(request.method!==method)throw new SharingError('method_not_allowed',405);
 // Internal services are callable by the isolated local harness. No HTTP route
 // or environment flag can bypass the missing trusted processor in production.
 if((!id||part!==undefined||action==='complete')&&!sharingCapabilities(env).uploadsEnabled)throw new SharingError('uploads_unavailable',503);
 const uploads=new UploadService(env,deps);
 if(!id)return {body:await uploads.create(request),status:201};
 if(action==='cancel')return {body:await uploads.cancel(request,id)};
 if(action==='complete')return {body:await uploads.complete(request,id),status:202};
 if(part!==undefined)return {body:await uploads.put(request,id,Number(part))};
 return {body:await uploads.status(request,id)};
}
export async function handleSharing(request:Request,env:SharingEnv,deps:AuthDependencies={}):Promise<Response|null>{
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(new URL(request.url).pathname!=='/api/sharing/config'){
  try{const result=await handlePublisher(request,env,deps)??await handleUploads(request,env,deps);if(!result)return null;return Response.json(result.body,{status:result.status??200,headers:{...headers,...('cookie' in result&&result.cookie?{'Set-Cookie':result.cookie}:{})}});}
  catch(error){if(error instanceof SharingError)return Response.json({error:error.code},{status:error.status,headers});return Response.json({error:'service_unavailable'},{status:503,headers});}
 }
 if(request.method!=='GET')return Response.json({error:'method_not_allowed'},{status:405,headers:{...headers,Allow:'GET'}});
 return Response.json(sharingCapabilities(env),{headers});
}
