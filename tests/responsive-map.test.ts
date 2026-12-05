// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, reactive } from 'vue';
import EventMap from '../src/memories/EventMap.vue';

// Exercise the actual Vue component; only the external map SDK and host DOM are replaced.
const sdk = vi.hoisted(() => ({ maps: [] as any[], markers: [] as any[] }));
vi.mock('../src/amap/sdk', () => ({
  loadAmap: async () => ({
    Map: class {
      centers: unknown[] = []; layers: any[] = []; destroyed = false; sizes = 0;
      constructor() { sdk.maps.push(this); }
      on(name: string, callback: Function) { if (name === 'complete') queueMicrotask(() => callback({})); }
      setFitView() {}
      setZoomAndCenter(zoom: number, point: number[]) { this.centers.push([zoom, point]); }
      setLayers(layers: any[]) { this.layers = layers; }
      setMapStyle() {}
      resize() { this.sizes++; }
      destroy() { this.destroyed = true; }
    },
    TileLayer: Object.assign(class { kind = 'standard'; }, { Satellite: class { kind = 'satellite'; }, RoadNet: class { kind = 'roads'; } }),
    Marker: class {
      constructor(public options: any) { sdk.markers.push(this); }
      setMap() {}
    },
  }),
  searchPlaces: vi.fn(),
}));

const tick = async () => { for (let i = 0; i < 6; i++) { await Promise.resolve(); await nextTick(); } };
let teardown: (() => void) | undefined;
afterEach(() => { teardown?.(); teardown = undefined; vi.unstubAllGlobals(); sdk.maps.length = 0; sdk.markers.length = 0; });

function mount() {
  let resize: () => void = () => {}; let disconnected = false;
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resize = callback; } observe() {} disconnect() { disconnected = true; } });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const point = { lng: 116.4, lat: 39.9, system: 'GCJ-02' as const };
  const props = reactive({ title: '联动地图', entries: [
    { id: 'a', label: '同址演出甲', href: '#concert/a', point, approximate: false },
    { id: 'b', label: '同址演出乙', href: '#concert/b', point, approximate: false },
  ], selectedId: '', focusRequest: 0, onSelect: vi.fn() });
  const root = document.createElement('div'); document.body.append(root);
  // Use a render function so mutations of the selection reach the mounted component.
  const realApp = createApp({ setup: () => () => h(EventMap, props) });
  realApp.mount(root); teardown = () => { realApp.unmount(); root.remove(); };
  return { root, props, resize: () => resize(), disconnected: () => disconnected };
}

describe('responsive map interaction', () => {
  it('opens all colocated events, emits selection, and focuses the display coordinates without remounting', async () => {
    const { root, props } = mount(); await tick();
    expect(sdk.markers).toHaveLength(1);
    sdk.markers[0].options.content.click(); await tick();
    expect(props.onSelect).toHaveBeenCalledWith(['a', 'b']);
    expect(root.textContent).toContain('同址演出甲'); expect(root.textContent).toContain('同址演出乙');
    props.selectedId = 'b'; await tick();
    expect(sdk.maps[0].centers.at(-1)).toEqual([16, [116.4, 39.9]]);
    expect(sdk.maps).toHaveLength(1);
  });
  it('repeats locate for the same selection and resizes the existing map, then releases its observer', async () => {
    const state = mount(); await tick();
    state.props.selectedId = 'a'; await tick();
    const count = sdk.maps[0].centers.length;
    state.props.focusRequest++; await tick();
    expect(sdk.maps[0].centers).toHaveLength(count + 1);
    state.resize(); expect(sdk.maps[0].sizes).toBe(1); expect(sdk.maps).toHaveLength(1);
    teardown?.(); teardown = undefined;
    expect(state.disconnected()).toBe(true); expect(sdk.maps[0].destroyed).toBe(true);
  });
});

it('switches satellite imagery and road labels without replacing map markers or selection', async () => {
  const { root, props } = mount(); await tick();
  props.selectedId = 'a'; await tick();
  const satellite = [...root.querySelectorAll('button')].find(button => button.textContent === '卫星');
  expect(satellite).toBeDefined(); satellite!.click(); await tick();
  expect(sdk.maps[0].layers.map((layer: any) => layer.kind)).toEqual(['satellite', 'roads']);
  expect(sdk.maps).toHaveLength(1); expect(sdk.markers).toHaveLength(1);
  expect(root.textContent).toContain('同址演出甲');
  [...root.querySelectorAll('button')].find(button => button.textContent === '标准')!.click(); await tick();
  expect(sdk.maps[0].layers.map((layer: any) => layer.kind)).toEqual(['standard']);
});
