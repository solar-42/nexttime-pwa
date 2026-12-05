import regionData from './data/concert-regions.json';

export const concertTypes = ['巡演专场', '音乐节', '晚会商演'] as const;
export type ConcertType = typeof concertTypes[number];
const regions: Record<string, string> = regionData;
const pinyin = new Intl.Collator('zh-CN-u-co-pinyin');
export const sortPlaces = (places: string[]) => [...new Set(places)].sort(pinyin.compare);
export const regionFor = (city: string) => Object.hasOwn(regions, city) ? regions[city] : undefined;
export const typeFor = (description: string): ConcertType => {
  if (description.includes('音乐节')) return '音乐节';
  return /巡演|专场/.test(description) ? '巡演专场' : '晚会商演';
};

export interface Concert {
  id: string;
  number: number;
  row: number;
  date: string;
  location: string;
  kind: string;
  region?: string;
  type?: ConcertType;
  localName?: string;
  edited?: boolean;
  publicRecordId?: string;
  publicRevision?: number;
  venue?: string | null;
  address?: string | null;
  mapUrl?: string | null;
  point?: import('./places').Point | null;
  songs: string[];
  links: { label?: string; cell: string; original: string | null; url: string | null }[];
}

export interface CatalogSnapshot {
  source: string;
  sheet: string;
  version: number;
  sha256: string;
  through: string;
  count: number;
  concerts: Concert[];
  releaseVersion?: number;
  aliases?: Record<string,string>;
}

export const catalog: CatalogSnapshot = {source:'GitHub · solar-42/fddm',sheet:'公共发行版',version:0,sha256:'',through:'',count:0,concerts:[]};
export const sortConcerts = (items: Concert[]) => [...items].sort((a, b) =>
  b.date.localeCompare(a.date) || b.number - a.number,
);

export function concertName(concert: Concert): string {
  if (concert.localName) return concert.localName;
  return /^(音乐节|演唱会|专场|拼盘|商演|路演|校园演出|校园活动|线下活动|品牌活动|综艺|晚会|歌会|活动|签售会|见面会)$/.test(concert.kind.trim())
    ? `${concert.location} · ${concert.kind}` : concert.kind;
}

export const concertCity = (concert: Concert) =>
  concert.location === '线上' ? null : concert.location === '中南财大' ? '武汉' : concert.location || null;

export const concertRegion = (concert: Concert) => concert.region ?? regionFor(concert.location) ?? '地区待补充';
export const concertType = (concert: Concert) => concert.type ?? typeFor(concert.kind);
export const concertRegions = (concerts: Concert[], year: string) => sortPlaces(concerts
  .filter(concert => !year || concert.date.slice(0, 4) === year).map(concertRegion));

export function filterConcerts(concerts: Concert[], query: string, year: string, location: string, kind: string) {
  const search = query.trim().toLocaleLowerCase();
  return concerts.filter(concert => (!year || concert.date.startsWith(year)) &&
    (!location || concertRegion(concert) === location) && (!kind || concertType(concert) === kind) &&
    (!search || [concertName(concert), concert.location, concertRegion(concert), concertType(concert), concert.kind, ...concert.songs]
      .some(text => text.toLocaleLowerCase().includes(search))));
}
