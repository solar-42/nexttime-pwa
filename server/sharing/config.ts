import {limits,POLICY_VERSION} from '../../shared/sharing/policy';
import type {SharingEnv} from './types';
const positive=(value:string|undefined)=>!!value&&/^[1-9]\d*$/.test(value)&&Number.isSafeInteger(Number(value));
export function publisherAuthReady(env:SharingEnv){return !!env.SHARING_DB&&!!env.RESEND_API_KEY&&!!env.MAIL_FROM&&/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(env.MAIL_FROM)&&env.SHARING_PUBLISHER_AUTH_ENABLED==='true'&&(env.SHARING_AUTH_KEY?.length??0)>=32&&(env.SHARING_EMAIL_KEY?.length??0)>=32&&positive(env.SHARING_DAILY_EMAILS)&&validOrigin(env.APP_ORIGIN);}
export function validOrigin(value:string|undefined){try{const url=new URL(value??'');return url.protocol==='https:'&&url.origin===value;}catch{return false;}}
export function sharingCapabilities(env:SharingEnv){
 const storageReady=!!env.SHARING_DB&&!!env.SHARING_MEDIA;
 let originReady=false;try{const url=new URL(env.APP_ORIGIN??'');originReady=url.protocol==='https:'&&url.origin===env.APP_ORIGIN;}catch{}
 const managementReady=!!env.SHARING_DB&&originReady&&(env.SHARING_AUTH_KEY?.length??0)>=32;
 const budgetReady=[env.SHARING_SITE_BYTES,env.SHARING_DAILY_DOWNLOAD_BYTES,env.SHARING_DAILY_REQUESTS,env.SHARING_PROCESSOR_CONCURRENCY,env.SHARING_DAILY_EMAILS].every(positive);
 // Enabling resources does not imply that unimplemented authentication/processing is available.
 const publisherAuthEnabled=publisherAuthReady(env),processingEnabled=false;
 return {policyVersion:POLICY_VERSION,limits,storageReady,managementReady,budgetReady,publisherAuthEnabled,processingEnabled,uploadsEnabled:storageReady&&budgetReady&&managementReady&&publisherAuthEnabled&&processingEnabled&&env.SHARING_UPLOADS_ENABLED==='true'};
}
