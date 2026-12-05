import type {PublicationSelection} from './contracts';
export const POLICY_VERSION='sharing-1' as const;
export const limits=Object.freeze({packageBytes:100*1024**2,photoBytes:10*1024**2,videoBytes:30*1024**2,photos:100,videos:10,fragments:250,pixels:50_000_000,totalPixels:300_000_000,side:16384,mediaTimeoutMs:30000});
function exact(value:unknown,keys:string[],field:string):asserts value is Record<string,unknown> {
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))throw Error(`${field} 字段不正确。`);
}
function string(value:unknown,max:number,field:string,nonempty=false) {if(typeof value!=='string'||value.length>max||(nonempty&&!value.trim()))throw Error(`${field} 长度不正确。`);}
function ids(value:unknown,max:number,field:string){if(!Array.isArray(value)||value.length>max||new Set(value).size!==value.length)throw Error(`${field} 数量不正确。`);for(const v of value)string(v,200,field,true);}
export function validateSelection(value:unknown):asserts value is PublicationSelection {
 exact(value,['eventId','memoryId','fragmentIds','assetIds','includeNote','includePendingMedia','keepExactTime','keepFragmentPlace','coverAssetId','extraPreviewAssetIds','title','summary','publisher'],'公开选择');
 for(const field of ['eventId','memoryId'])string(value[field],200,field,true);
 string(value.title,160,'标题',true);string(value.summary,500,'简介');
 ids(value.fragmentIds,limits.fragments,'片段');ids(value.assetIds,limits.photos+limits.videos,'媒体');ids(value.extraPreviewAssetIds,3,'补充图片');
 for(const key of ['includeNote','includePendingMedia','keepExactTime','keepFragmentPlace'])if(typeof value[key]!=='boolean')throw Error(`${key} 必须为布尔值。`);
 if(value.coverAssetId!==null)string(value.coverAssetId,200,'封面',true);
 exact(value.publisher,['publisherId','displayName','avatarAssetId'],'公开署名');
 string(value.publisher.publisherId,200,'发布身份',true);string(value.publisher.displayName,60,'公开昵称',true);
 if(value.publisher.avatarAssetId!==null)string(value.publisher.avatarAssetId,200,'公开头像',true);
}
