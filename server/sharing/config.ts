import {limits,POLICY_VERSION} from '../../shared/sharing/policy';
import type {SharingEnv} from './types';
const positive=(value:string|undefined)=>!!value&&/^[1-9]\d*$/.test(value)&&Number.isSafeInteger(Number(value));
export function sharingCapabilities(env:SharingEnv){
 const storageReady=!!env.SHARING_DB&&!!env.SHARING_MEDIA;
 let originReady=false;try{const url=new URL(env.APP_ORIGIN??'');originReady=url.protocol==='https:'&&url.origin===env.APP_ORIGIN;}catch{}
 const managementReady=!!env.SHARING_DB&&originReady&&(env.SHARING_AUTH_KEY?.length??0)>=32;
 const budgetReady=[env.SHARING_SITE_BYTES,env.SHARING_DAILY_DOWNLOAD_BYTES,env.SHARING_DAILY_REQUESTS,env.SHARING_PROCESSOR_CONCURRENCY,env.SHARING_DAILY_EMAILS].every(positive);
 // Enabling resources does not imply that unimplemented authentication/processing is available.
 const publisherAuthEnabled=false,processingEnabled=false;
 return {policyVersion:POLICY_VERSION,limits,storageReady,managementReady,budgetReady,publisherAuthEnabled,processingEnabled,uploadsEnabled:storageReady&&budgetReady&&managementReady&&publisherAuthEnabled&&processingEnabled&&env.SHARING_UPLOADS_ENABLED==='true'};
}
