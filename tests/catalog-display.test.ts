import { expect, test } from 'vitest';
import { projectRelease } from '../src/public-catalog/projection';
import { loadLocalCatalog } from '../src/memories/catalog-sync';
import { records } from './fixtures/public-release';
import type { PublicRelease } from '../src/public-catalog/types';
const make = () => {
  const rows = records();
  const event = rows.find(r => r.kind === 'event')!;
  event.data.location.coordinates = { longitude: 116.344063, latitude: 39.941906, system: 'GCJ02', precision: 'venue' };
  event.data.location.mapUrl = 'https://surl.amap.com/example';
  event.data.links = [{ label: '生活巡演全场回看', url: 'https://www.bilibili.com/video/BV123', kind: 'video' }];
  return { records: rows, releaseVersion: 2, stateSha256: 'a'.repeat(64), aliases: {} } as PublicRelease;
};
test('keeps exact GCJ02 venue coordinates and source link labels in the display projection', () => {
  const concert = projectRelease(make()).concerts[0];
  expect(concert.point).toEqual({ lng: 116.344063, lat: 39.941906, system: 'GCJ-02' });
  expect(concert.links[0].label).toBe('生活巡演全场回看');
});
test('reprojects installed records offline so an old cached projection no longer drops map coordinates', async () => {
  const release = make(); const old = projectRelease(release); old.concerts[0].point = null;
  const loaded = await loadLocalCatalog({ readCatalog: async () => old, readPublicRelease: async () => release });
  expect(loaded.snapshot.concerts[0].point).toMatchObject({ lng: 116.344063, system: 'GCJ-02' });
});
