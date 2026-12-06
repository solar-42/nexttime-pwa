export interface PublicationIdentity { publisherId:string; displayName:string; avatarAssetId:string|null }
export interface EventAssociation { datasetId:'fddm'; recordId:string; revision:number }
export interface PublicationSelection {
  eventId:string; memoryId:string; fragmentIds:string[]; assetIds:string[];
  includeNote:boolean; includePendingMedia:boolean; keepExactTime:boolean; keepFragmentPlace:boolean;
  coverAssetId:string|null; extraPreviewAssetIds:string[]; title:string; summary:string; publisher:PublicationIdentity;
}
export interface PublicationView {
  title:string; summary:string; publisher:PublicationIdentity;
  event:{title:string;date:string|null;country:string|null;region:string|null;city:string|null;venue:string|null;type:string|null;association:EventAssociation|null};
  background:{artists:string[];address:string|null;mapUrl:string|null;coordinates:string|null;startsAt:string|null;timeZone:string|null;originalType:string|null;status:string;mode:string;setlistStatus:string;songs:string[];links:{title:string;url:string}[];credits:string[];authors:string[]};
  fragments:{id:string;title:string;text:string;dateTime:string|null;timeZone:string|null;stage:string;place:string|null;assetIds:string[];captions:{assetId:string;text:string}[];links:{title:string;url:string}[];credits:string[]}[];
  assets:{id:string;kind:'photo'|'video';mimeType:string;bytes:number;width:number|null;height:number|null;description:string;credits:string[]}[];
  coverAssetId:string|null;extraPreviewAssetIds:string[];
  photoCount:number;videoCount:number;fragmentCount:number;packageBytes:number;
}
export interface PreparedPublication {
  file:File;packageSha256:string;contentSha256:string;consentSha256:string;policyVersion:'sharing-1';
  preview:PublicationView;storageEstimateBytes:number;
}
export interface ConsentBody {
  policyVersion:'sharing-1';packageSha256:string;title:string;summary:string;publisher:PublicationIdentity;
  coverAssetId:string|null;extraPreviewAssetIds:string[];eventAssociation:EventAssociation|null;
}
