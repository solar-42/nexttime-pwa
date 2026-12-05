// SPDX-License-Identifier: Apache-2.0
// Browser metadata-only adaptation of solar-42/fddm.
const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
export function mediaPath(sha256,mimeType) {
  if(!/^[0-9a-f]{64}$/.test(sha256) || !extensions[mimeType])throw new Error('Invalid public image hash/type');
  return `media/sha256/${sha256.slice(0,2)}/${sha256}.${extensions[mimeType]}`;
}
export function collectMediaFiles(records) {
  const files=new Map();
  for(const r of records.filter(r=>r.kind==='media'))for(const file of r.data.files) {
    const {role,...blob}=file;
    if(file.path!==mediaPath(file.sha256,file.mimeType))throw new Error('Media path/hash/type mismatch');
    if(file.width*file.height>40_000_000)throw new Error('Image exceeds pixel limit');
    const prior=files.get(file.sha256);
    if(prior && ['path','mimeType','bytes','width','height'].some(k=>prior[k]!==blob[k]))throw new Error('Conflicting metadata for shared media hash');
    files.set(file.sha256,blob);
  }
  return [...files.values()].sort((a,b)=>a.sha256.localeCompare(b.sha256));
}
export function validateMediaMetadata(records,byId=new Map(records.map(r=>[r.id,r]))) {
  collectMediaFiles(records);
  for(const r of records) {
    const d=r.data;
    if(r.kind==='media') {
      if(new Set(d.files.map(f=>f.role)).size!==d.files.length)throw new Error('Duplicate media variant role');
      if(!d.rights.allowDerivatives && d.files.some(f=>f.role==='thumbnail'))throw new Error('Thumbnail requires derivative permission');
    }
    if(!['event','album','artist'].includes(r.kind))continue;
    const used=new Set(),roles={event:['poster','live_photo','other'],album:['album_cover','other'],artist:['artist_photo','other']}[r.kind];
    for(const usage of d.media??[]) {
      const media=byId.get(usage.mediaId);
      if(!media || media.kind!=='media' || media.data.availability==='withdrawn')throw new Error('Invalid/withdrawn media reference');
      if(used.has(usage.mediaId))throw new Error('Duplicate media reference');used.add(usage.mediaId);
      if(!roles.includes(usage.role))throw new Error('Media usage role does not match its owner');
    }
    if(d.coverMediaId && (!used.has(d.coverMediaId) || byId.get(d.coverMediaId)?.data.availability!=='hosted'))throw new Error('Cover must reference hosted media in its own gallery');
  }
}

