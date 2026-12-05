import data from './data/city-points.json';

export interface Point { lat: number; lng: number; system?: 'WGS84' | 'GCJ-02' }
const cities: Record<string, Point> = data;

export function cityPoint(city?: string | null): Point | undefined {
  if (!city) return;
  for (const name of [city, city.replace(/市$/, '')]) {
    if (Object.hasOwn(cities, name)) return cities[name];
  }
}

export function validPoint(point?: Point | null): point is Point {
  return !!point && (point.system === undefined || point.system === 'WGS84' || point.system === 'GCJ-02') && Number.isFinite(point.lat) && Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;
}
