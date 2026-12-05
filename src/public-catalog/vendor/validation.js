// SPDX-License-Identifier: Apache-2.0
// Browser adaptation of solar-42/fddm scripts/lib/catalog.mjs. See NOTICE.md.
import canonicalize from 'canonicalize';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { recordV1, recordV2, protocolV3 } from './schemas.js';
import { validateMediaMetadata } from './media.js';
export const hash = bytes => bytesToHex(sha256(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes));
export const jcs = value => canonicalize(value);
export const recordHash = record => hash(jcs(record));
export const sorted = records => [...records].sort((a,b)=>a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const stateHash = records => hash(sorted(records).map(r=>`${r.id}\t${recordHash(r)}\n`).join(''));
export function validateSchema(value, protocol=false) {
 const validate = protocol ? protocolV3 : value?.schemaVersion===1 ? recordV1 : value?.schemaVersion===2 ? recordV2 : null;
 if (!validate || !validate(value)) throw Error('公共资料格式不受支持或校验失败。');
}
function validDate(value) {
  if(value===null) return;
  if(!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) throw new Error('Invalid date');
  const full=value.length===4?`${value}-01-01`:value.length===7?`${value}-01`:value;
  if(Number.isNaN(Date.parse(full)) || new Date(full).toISOString().slice(0,10)!==full) throw new Error(`Invalid calendar date: ${value}`);
}
const unique=(values,label)=>{if(new Set(values).size!==values.length)throw new Error(`Duplicate ${label}`);};
const countries=new Set('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' '));
function pointer(object,path) {
  if(path==='')return true;
  for(const part of path.slice(1).split('/').map(s=>s.replace(/~1/g,'/').replace(/~0/g,'~'))) {
    if(!object || !Object.hasOwn(object,part))return false;object=object[part];
  }
  return true;
}
function publicStrings(value) {
  if(typeof value==='string') {
    if(/(?:file:\/\/|\/Users\/|\/private\/|Bearer\s+[A-Za-z0-9._-]{12}|-----BEGIN .*PRIVATE KEY-----)/i.test(value))throw new Error('Private path or credential in public record');
    if(/^https?:\/\//i.test(value)) {
      const u=new URL(value);
      if(u.protocol!=='https:' || u.username || u.password || [...u.searchParams.keys()].some(k=>/^(access_token|token|xsec_token|signature|x-amz-signature|jwt|secret|password|auth)$/i.test(k)))throw new Error('Unsafe public URL');
    }
  } else if(value && typeof value==='object')Object.values(value).forEach(publicStrings);
}
export function validateRecords(records,{previousRecords,allowLaterNewRevision=false}={}) {
  const byId=new Map();
  for(const r of records) {
    validateSchema(r);publicStrings(r);
    if(!r.updatedAt.endsWith('Z'))throw new Error('updatedAt must be UTC with Z suffix');
    if((r.data.title!==undefined && !r.data.title.trim()) || (r.data.name!==undefined && !r.data.name.trim()))throw new Error('Blank title/name');
    if(byId.has(r.id))throw new Error(`Duplicate record ID ${r.id}`);byId.set(r.id,r);
  }
  const ref=(id,kinds)=>{
    if(id===null || id===undefined)return;
    const r=byId.get(id);if(!r || !kinds.includes(r.kind))throw new Error(`Invalid reference ${id}: expected ${kinds.join('/')}`);
  };
  for(const r of records) {
    for(const s of r.sources) {ref(s.sourceId,['source']);for(const f of s.fields)if(!pointer(r,f))throw new Error(`Unresolved source field ${f}`);}
    const d=r.data;
    if(d.language) { try {Intl.getCanonicalLocales(d.language);}catch{throw new Error('Invalid BCP 47 language');} }
    if(r.kind==='source')validDate(d.contentAsOf);
    if(r.kind==='song') for(const credit of d.credits)ref(credit.artistId,['artist']);
    if(r.kind==='recording') {d.songIds.forEach(id=>ref(id,['song']));d.performerIds.forEach(id=>ref(id,['artist']));ref(d.sourceEventId,['event']);}
    if(r.kind==='album') {
      d.artistIds.forEach(id=>ref(id,['artist']));validDate(d.releaseDate);unique(d.tracks.map(t=>t.id),'track ID');unique(d.tracks.map(t=>`${t.disc}:${t.number}`),'track number');
      let prior=[0,0];for(const t of d.tracks) {ref(t.songId,['song']);ref(t.recordingId,['recording']);if(t.disc<prior[0] || (t.disc===prior[0] && t.number<=prior[1]))throw new Error('Tracks are not sorted');prior=[t.disc,t.number];}
    }
    if(r.kind==='event') {
      d.artistIds.forEach(id=>ref(id,['artist']));validDate(d.time.date);
      if(d.location.countryCode && !countries.has(d.location.countryCode))throw new Error('Invalid ISO country code');
      if(d.time.timeZone)try{new Intl.DateTimeFormat('en',{timeZone:d.time.timeZone});}catch{throw new Error('Invalid timezone');}
      if(d.time.startsAt) {
        if(d.time.date?.length!==10 || !d.time.timeZone)throw new Error('startsAt requires full date and timezone');
        const parts=new Intl.DateTimeFormat('en-CA',{timeZone:d.time.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(d.time.startsAt));
        const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));if(`${p.year}-${p.month}-${p.day}`!==d.time.date)throw new Error('startsAt date mismatch');
      }
      unique(d.setlist.map(e=>e.id),'setlist entry ID');
      d.setlist.forEach((e,i)=>{if(e.position!==i+1)throw new Error('Setlist positions must be contiguous');e.performerIds.forEach(id=>ref(id,['artist']));for(const p of e.parts){ref(p.songId,['song']);ref(p.recordingId,['recording']);if(p.recordingId && p.songId && !byId.get(p.recordingId).data.songIds.includes(p.songId))throw new Error('Recording/song mismatch');}});
      if(d.setlistStatus==='unknown' && d.setlist.length)throw new Error('Unknown setlist must be empty');
      if(d.setlistStatus==='complete' && !d.setlist.length)throw new Error('Complete setlist cannot be empty');
    }
    if(r.kind==='lyrics') {
      ref(d.songId,['song']);ref(d.recordingId,['recording']);ref(d.basedOnLyricsId,['lyrics']);
      if(d.recordingId && !byId.get(d.recordingId).data.songIds.includes(d.songId))throw new Error('Lyrics recording/song mismatch');
      let last=-1;for(const line of d.lines) {
        if(d.format==='plain' && (line.startMs!==null || line.endMs!==null || d.offsetMs!==0))throw new Error('Plain lyrics cannot have timing');
        if(d.format==='line_timed') {if(line.startMs===null || line.startMs<last || (line.endMs!==null && line.endMs<=line.startMs))throw new Error('Invalid lyrics timing');last=line.startMs;}
      }
      const seen=new Set([r.id]);let id=d.basedOnLyricsId;
      while(id) {if(seen.has(id))throw new Error('Lyrics reference cycle');seen.add(id);id=byId.get(id)?.data.basedOnLyricsId;}
    }
    if(r.kind==='tombstone' && d.replacedBy) {ref(d.replacedBy,[d.originalKind]);if(d.replacedBy===r.id)throw new Error('Self replacement');}
  }
  validateMediaMetadata(records,byId);
  if(previousRecords) {
    const previous=new Map(previousRecords.map(r=>[r.id,r]));
    for(const old of previous.values()) {
      const next=byId.get(old.id);if(!next)throw new Error(`Missing ${old.id}; removal requires a tombstone`);
      if(recordHash(next)===recordHash(old))continue;
      if(next.schemaVersion<old.schemaVersion)throw new Error('Record schema downgrade is not allowed');
      if(next.revision<=old.revision)throw new Error(`Changed record requires higher revision: ${old.id}`);
      if(Date.parse(next.updatedAt)<Date.parse(old.updatedAt))throw new Error('updatedAt moved backwards');
      if(old.kind==='tombstone' && next.kind!=='tombstone')throw new Error('Tombstone cannot be resurrected');
      if(next.kind!==old.kind && !(next.kind==='tombstone' && next.data.originalKind===old.kind))throw new Error('Record kind changed');
    }
    if(!allowLaterNewRevision)for(const r of records)if(!previous.has(r.id) && r.revision!==1)throw new Error('New record revision must start at 1');
  }
  return records;
}
