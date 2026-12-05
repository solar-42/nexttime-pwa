import type {CatalogSnapshot, Concert, ConcertType} from '../memories/catalog';
import type {PublicRecord, PublicRelease} from './types';
const types:Record<string,ConcertType>={concert:'巡演专场',festival:'音乐节',commercial_gala:'晚会商演'};
export function projectRelease(release:PublicRelease):CatalogSnapshot {
  const concerts:Concert[]=release.records.filter(r=>r.kind==='event').map((r,index)=>{
    const d=r.data;const loc=d.location;const point=loc.coordinates;
    const country=loc.countryCode?new Intl.DisplayNames(['zh-CN'],{type:'region'}).of(loc.countryCode):undefined;
    const region=loc.countryCode&&!['CN','HK','MO','TW'].includes(loc.countryCode)?country:loc.region??country;
    return {id:r.id,number:index+1,row:0,date:d.time.date??'',location:loc.mode==='online'?'线上':loc.city??loc.region??'地点待补充',
      kind:d.title,region:loc.mode==='online'?'线上':region,
      type:types[d.performanceType],songs:d.setlist.map((e:any)=>e.parts.map((p:any)=>p.title).join(' / ')),
      links:d.links.map((l:any,index:number)=>({cell:`R${index+1}`,label:l.label,original:l.label,url:l.url})),
      venue:loc.venue,address:loc.address,mapUrl:loc.mapUrl,
      point:point && ['WGS84','GCJ02'].includes(point.system) && point.precision==='venue' ? {lat:point.latitude,lng:point.longitude,system:point.system==='GCJ02'?'GCJ-02':'WGS84'} : null,
      publicRecordId:r.id,publicRevision:r.revision};
  });
  return {source:'GitHub · solar-42/fddm',sheet:'公共发行版',version:release.releaseVersion,sha256:release.stateSha256,
    through:concerts.reduce((m,c)=>c.date>m?c.date:m,''),count:concerts.length,concerts,releaseVersion:release.releaseVersion,aliases:release.aliases};
}
const identity=(date:string,city:string,title:string)=>[date,city,title].map(s=>s.trim()).join('|');
export function legacyAliases(old:CatalogSnapshot|undefined,rows:PublicRecord[],existing:Record<string,string>={}):Record<string,string>{
  const result={...existing};if(!old||old.releaseVersion)return result;
  const matches=new Map<string,Set<string>>();
  for(const r of rows.filter(r=>r.kind==='event')){
    const d=r.data;const keys=[identity(d.time.date??'',d.location.mode==='online'?'线上':d.location.city??'',d.title)];
    for(const source of r.sources){const key=source.locator.match(/(?:^|; )key=(.*)$/)?.[1];if(key)keys.push(key);}
    for(const key of keys){const values=matches.get(key)??new Set<string>();values.add(r.id);matches.set(key,values);}
  }
  for(const c of old.concerts){const found=matches.get(identity(c.date,c.location,c.kind));if(found?.size===1)result[c.id]=[...found][0];}
  return result;
}
