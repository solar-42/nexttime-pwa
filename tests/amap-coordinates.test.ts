import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { amapLink, mapPoints } from '../src/amap/coordinates';
import { validPoint } from '../src/memories/places';
import type { SDK } from '../src/amap/sdk';
import { MemoryStore } from '../src/memories/store';

describe('AMap coordinate boundary', () => {
  it('converts legacy WGS84 once, preserves source values and skips GCJ-02 points', async () => {
    const convertFrom = vi.fn((points, _system, done) => done('complete', { locations: points.map(([lng, lat]: number[]) => ({ getLng: () => lng + .006, getLat: () => lat + .001 })) }));
    const sdk = { convertFrom } as unknown as SDK;
    const old = { lat: 39.9, lng: 116.3 }, gcj = { lat: 39.91, lng: 116.31, system: 'GCJ-02' as const };
    const mapped = await mapPoints(sdk, [old, old, gcj]);
    expect(mapped[0].lat).toBeCloseTo(39.901, 6);
    expect(mapped[0].lng).toBeCloseTo(116.306, 6);
    expect(mapped[0].system).toBe('GCJ-02');
    expect(mapped[1]).toEqual(mapped[0]); expect(mapped[2]).toEqual(gcj);
    expect(old).toEqual({ lat: 39.9, lng: 116.3 });
    await mapPoints(sdk, [old]);
    expect(convertFrom).toHaveBeenCalledTimes(1);
    expect(convertFrom.mock.calls[0]?.[0]).toEqual([[116.3, 39.9]]);
  });
  it('rejects conversion errors and unknown coordinate systems rather than drawing shifted points', async () => {
    const sdk = { convertFrom: (_p: unknown, _s: unknown, done: Function) => done('error', {}) } as unknown as SDK;
    await expect(mapPoints(sdk, [{ lat: 31.2, lng: 121.4 }])).rejects.toThrow('转换失败');
    expect(validPoint({ lat: 31, lng: 121, system: 'BD09' } as any)).toBe(false);
  });
  it('puts the correct coordinate system in external AMap links', () => {
    expect(new URL(amapLink('演出', { lat: 39, lng: 116 })!).searchParams.get('coordinate')).toBe('wgs84');
    expect(new URL(amapLink('演出', { lat: 39, lng: 116, system: 'GCJ-02' })!).searchParams.get('coordinate')).toBe('gaode');
    expect(new URL(amapLink('北京大学')!).hostname).toBe('uri.amap.com');
    expect(amapLink('')).toBeNull();
  });
  it('keeps the coordinate system through local event persistence', async () => {
    const store = new MemoryStore('amap-point-' + crypto.randomUUID());
    const point = { lat: 39.99, lng: 116.31, system: 'GCJ-02' as const };
    try {
      const entry = await store.create({ name: '坐标持久化', point });
      expect((await store.list()).find(item => item.event.id === entry.event.id)?.event.point).toEqual(point);
    } finally { await store.delete(); }
  });
});
