import type {SharingEnv} from './types';
import {sharingCapabilities} from './config';
import {handlePublisher,type AuthDependencies} from './auth';
import {SharingError} from './errors';
export async function handleSharing(request:Request,env:SharingEnv,deps:AuthDependencies={}):Promise<Response|null>{
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(new URL(request.url).pathname!=='/api/sharing/config'){
  try{const result=await handlePublisher(request,env,deps);if(!result)return null;return Response.json(result.body,{status:result.status??200,headers:{...headers,...(result.cookie?{'Set-Cookie':result.cookie}:{})}});}
  catch(error){if(error instanceof SharingError)return Response.json({error:error.code},{status:error.status,headers});return Response.json({error:'service_unavailable'},{status:503,headers});}
 }
 if(request.method!=='GET')return Response.json({error:'method_not_allowed'},{status:405,headers:{...headers,Allow:'GET'}});
 return Response.json(sharingCapabilities(env),{headers});
}
