// The repository schemas are authoritative. Dynamic data stays behind their validator.
export interface PublicRecord {
  id: string; kind: string; schemaVersion: number; revision: number; updatedAt: string;
  sources: {sourceId: string; locator: string; fields: string[]}[];
  data: Record<string, any>;
}
export interface FileDescriptor {path:string;bytes:number;sha256:string;uncompressedBytes?:number}
export interface Channel {documentType:'channel';protocolVersion:3;datasetId:'fddm';releaseVersion:number;manifest:FileDescriptor}
export interface ReleaseManifest {
  documentType:'manifest';protocolVersion:3;datasetId:'fddm';releaseVersion:number;recordSchemaVersion:number;
  previousReleaseVersion:number|null;stateSha256:string;recordCount:number;activeRecordCount:number;
  snapshot:FileDescriptor;deltas:{fromVersion:number;fromStateSha256:string;changedRecordCount:number;file:FileDescriptor}[];
  media:{fileCount:number;totalBytes:number};publicPackage:FileDescriptor & {recordSetSha256:string};
}
export interface PublicRelease {
  channel:Channel;channelETag?:string;id:'fddm';datasetId:'fddm';releaseVersion:number;manifestSha256:string;stateSha256:string;
  records:PublicRecord[];aliases:Record<string,string>;installedAt:string;manifest:ReleaseManifest;
}
