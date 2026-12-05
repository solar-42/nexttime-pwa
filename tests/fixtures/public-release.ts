import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import canonicalize from 'canonicalize';
import fixture from './public-records.json';
export const records = () => structuredClone(fixture);
export const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
export const stateHash = (rows: any[]) => hash([...rows].sort((a,b)=>a.id<b.id?-1:1).map(r=>`${r.id}\t${hash(canonicalize(r)!)}\n`).join(''));
export function release(version = 1, rows: any[] = records(), base?: {version: number; rows: any[]}) {
  const assets = new Map<string, Uint8Array>();
  const file = (name: string, body: Uint8Array, extra = {}) => {
    const path = `releases/${version}/${name}`; assets.set('/api/catalog/' + path, body);
    return { path, bytes: body.length, sha256: hash(body), ...extra };
  };
  const pack = (name: string, data: any[]) => {
    const raw = Buffer.from([...data].sort((a,b)=>a.id<b.id?-1:1).map(r=>canonicalize(r)+'\n').join(''));
    return file(name, gzipSync(raw), {uncompressedBytes: raw.length});
  };
  const manifest = { documentType:'manifest', protocolVersion:3, recordSchemaVersion:1, datasetId:'fddm', releaseVersion:version,
    previousReleaseVersion:base?.version??null, sourceCommit:'a'.repeat(40), publishedAt:'2026-11-30T00:00:00Z', summary:'测试发行',
    stateSha256:stateHash(rows), recordCount:rows.length, activeRecordCount:rows.filter(r=>r.kind!=='tombstone').length,
    snapshot:pack('snapshot.ndjson.gz',rows), deltas:base?[{fromVersion:base.version,fromStateSha256:stateHash(base.rows),
      changedRecordCount:rows.filter(r=>canonicalize(r)!==canonicalize(base.rows.find(x=>x.id===r.id))).length,
      file:pack(`delta-from-${base.version}.ndjson.gz`,rows.filter(r=>canonicalize(r)!==canonicalize(base.rows.find(x=>x.id===r.id))))}]:[],
    media:{fileCount:0,totalBytes:0},publicPackage:{path:`releases/${version}/fddm-public.nexttime`,bytes:1,sha256:'b'.repeat(64),containerVersion:2,contentSchemaVersion:3,scope:'public_catalog',recordSetSha256:stateHash(rows)} };
  const channel = {documentType:'channel',protocolVersion:3,datasetId:'fddm',releaseVersion:version,manifest:file('manifest.json',Buffer.from(JSON.stringify(manifest)))};
  assets.set('/api/catalog/latest.json',Buffer.from(JSON.stringify(channel)));
  const visited: string[] = [];
  const request = async (input: RequestInfo | URL) => {
    const path = String(input); visited.push(path);
    const body = assets.get(path);
    return body ? new Response(new Uint8Array(body),{headers:{'Content-Type':path.endsWith('.gz')?'application/gzip':'application/json',ETag:'"fixture"'}}) : new Response(null,{status:404});
  };
  return {assets,manifest,channel,request,visited};
}
