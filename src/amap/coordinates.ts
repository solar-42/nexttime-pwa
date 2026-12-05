import type { Point } from '../memories/places';
import { validPoint } from '../memories/places';
import type { SDK } from './sdk';
const cache = new Map<string, Point>();
const key = (point: Point) => `${point.lng},${point.lat}`;
// Existing untagged points and GeoNames references are WGS84. Never rewrite them.
// Newly selected points carry GCJ-02, avoiding a lossy inverse or double conversion.
export async function mapPoints(sdk: SDK, points: Point[]): Promise<Point[]> {
  if (points.some(point => !validPoint(point))) throw Error('地点坐标无效，请检查经纬度。');
  const missing = [...new Map(points.filter(point => point.system !== 'GCJ-02' && !cache.has(key(point))).map(point => [key(point), point])).values()];
  for (let i = 0; i < missing.length; i += 40) {
    const batch = missing.slice(i, i + 40);
    const converted = await new Promise<Point[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('地点坐标转换超时，请重试。')), 15000);
      sdk.convertFrom(batch.map(point => [point.lng, point.lat]), 'gps', (status, result) => {
        clearTimeout(timer);
        const values: Point[] = result.locations?.map(p => ({ lng: p.getLng(), lat: p.getLat(), system: 'GCJ-02' })) ?? [];
        if (status !== 'complete' || values.length !== batch.length || values.some(p => !validPoint(p))) return reject(Error('地点坐标转换失败，请重试。'));
        resolve(values);
      });
    });
    converted.forEach((point, offset) => cache.set(key(batch[offset]), point));
  }
  return points.map(point => point.system === 'GCJ-02' ? point : cache.get(key(point))!);
}
export function amapLink(query: string, point?: Point | null): string | null {
  if (validPoint(point)) {
    return `https://uri.amap.com/marker?${new URLSearchParams({ position: `${point.lng},${point.lat}`, name: query || '演出地点', coordinate: point.system === 'GCJ-02' ? 'gaode' : 'wgs84', src: 'NextTime', callnative: '1' })}`;
  }
  return query.trim() ? `https://uri.amap.com/search?${new URLSearchParams({ keyword: query, src: 'NextTime', callnative: '1' })}` : null;
}
