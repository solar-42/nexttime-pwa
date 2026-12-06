import type {SharingEnv} from './types';
import {sharingCapabilities} from './config';
export function handleSharing(request:Request,env:SharingEnv):Response|null{
 if(new URL(request.url).pathname!=='/api/sharing/config')return null;
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(request.method!=='GET')return Response.json({error:'method_not_allowed'},{status:405,headers:{...headers,Allow:'GET'}});
 return Response.json(sharingCapabilities(env),{headers});
}
