<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { loadAmap, searchPlaces, type SDK, type MapView, type Marker, type SearchResult, type LngLat } from '../amap/sdk';
import { mapPoints } from '../amap/coordinates';
import type { Appearance } from './preferences';
import { validPoint, type Point } from './places';

export interface MapEntry { id: string; label: string; href: string; point: Point; approximate: boolean }
const props = defineProps<{ title: string; entries?: MapEntry[]; edit?: boolean; point?: Point | null; center?: Point; query?: string; selectedId?: string; focusRequest?: number }>();
const emit = defineEmits<{ select: [ids: string[]]; pick: [point: Point]; place: [place: { name: string; address: string; point: Point }] }>();
const surface = ref<HTMLElement>();
const selection = ref<MapEntry[]>([]);
const state = ref<'loading' | 'amap' | 'error'>('loading');
const failure = ref('');
const mapMode = ref<'standard' | 'satellite'>('standard');
let baseLayers: object[] | undefined, satelliteLayers: object[] | undefined;
function applyMapMode() {
  if (!map || !sdk) return;
  baseLayers ??= [new sdk.TileLayer()];
  if (mapMode.value === 'satellite') satelliteLayers ??= [new sdk.TileLayer.Satellite(), new sdk.TileLayer.RoadNet()];
  map.setLayers(mapMode.value === 'satellite' ? satelliteLayers! : baseLayers);
  if (mapMode.value === 'standard') map.setMapStyle(style.value);
}
const appearance = inject('map-appearance', computed<Appearance>(() => 'auto'));
const systemDark = ref(false);
const dark = computed(() => appearance.value === 'dark' || appearance.value === 'auto' && systemDark.value);
const style = computed(() => `amap://styles/${dark.value ? 'dark' : 'normal'}`);
const query = ref(props.query || '');
const searching = ref(false);
const searchStatus = ref('');
const candidates = ref<NonNullable<SearchResult['poiList']>['pois']>([]);
let map: MapView | undefined, sdk: SDK | undefined;
let pins: Marker[] = [], editorPin: Marker | undefined;
let disposed = false, revision = 0, searchRevision = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let media: MediaQueryList | undefined;
const pinLocations = new Map<string, { point: Point; entries: MapEntry[] }>();
let sizeObserver: ResizeObserver | undefined;
function focusEntry() {
  const group = pinLocations.get(props.selectedId || '');
  if (!map || !group || props.edit) return;
  selection.value = group.entries;
  map.setZoomAndCenter(group.entries.every(item => item.approximate) ? 11 : 16, [group.point.lng, group.point.lat]);
}
const appearanceChanged = () => { systemDark.value = media?.matches ?? false; };
function picked(location: LngLat) {
  const point: Point = { lat: Number(location.getLat().toFixed(6)), lng: Number(location.getLng().toFixed(6)), system: 'GCJ-02' };
  if (validPoint(point)) emit('pick', point);
}
function destroy() { ++revision; clearTimeout(timer); map?.destroy(); map = undefined; baseLayers = undefined; satelliteLayers = undefined; pins = []; editorPin = undefined; pinLocations.clear(); }
function failed(error: unknown) {
  if (disposed) return;
  failure.value = error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : '地图暂时不可用，请检查网络后重试。';
  state.value = 'error'; destroy();
}
async function renderPins(centerEditor = false) {
  if (!map || !sdk) return;
  const current = map, at = ++revision;
  try {
    if (props.edit) {
      const source = props.point ?? props.center;
      const point = source ? (await mapPoints(sdk, [source]))[0] : undefined;
      if (disposed || at !== revision || current !== map) return;
      if (props.point && point) {
        if (editorPin) editorPin.setPosition([point.lng, point.lat]);
        else {
          editorPin = new sdk.Marker({ map, position: [point.lng, point.lat], draggable: true, title: '场馆标注，可拖动' });
          editorPin.on('dragend', event => picked(event.lnglat));
        }
      } else { editorPin?.setMap(null); editorPin = undefined; }
      if (centerEditor && point) map.setZoomAndCenter(props.point ? 16 : 11, [point.lng, point.lat]);
      return;
    }
    const entries = (props.entries ?? []).filter(entry => validPoint(entry.point));
    const points = await mapPoints(sdk, entries.map(entry => entry.point));
    if (disposed || at !== revision || current !== map) return;
    pins.forEach(pin => pin.setMap(null)); pins = []; selection.value = []; pinLocations.clear();
    const groups = new Map<string, { point: Point; entries: MapEntry[] }>();
    entries.forEach((entry, i) => {
      const point = points[i], key = `${point.lng},${point.lat}`;
      if (!groups.has(key)) groups.set(key, { point, entries: [] });
      groups.get(key)!.entries.push(entry);
    });
    for (const { point, entries: items } of groups.values()) {
      items.forEach(item => pinLocations.set(item.id, { point, entries: items }));
      const city = items.every(entry => entry.approximate);
      const title = `${items[0].label}${items.length > 1 ? `等 ${items.length} 场` : ''}${city ? ' · 城市参考点' : ' · 场馆标注'}`;
      const button = document.createElement('button'); button.type = 'button'; button.className = `amap-event-pin ${city ? 'city-pin' : 'exact-pin'}`;
      button.textContent = String(items.length); button.setAttribute('aria-label', title);
      button.addEventListener('click', event => { event.stopPropagation(); selection.value = items; emit('select', items.map(item => item.id)); });
      pins.push(new sdk.Marker({ map, position: [point.lng, point.lat], content: button, anchor: 'center', title }));
    }
    if (pins.length) map.setFitView(pins, true, [40, 40, 40, 40], 11);
    else map.setZoomAndCenter(4, [108, 34]);
    focusEntry();
  } catch (error) { if (at === revision && map === current) failed(error); }
}
async function start() {
  destroy(); state.value = 'loading'; failure.value = '';
  const at = revision;
  try {
    sdk = await loadAmap();
    if (disposed || at !== revision || !surface.value) return;
    map = new sdk.Map(surface.value, { center: [108, 34], zoom: 4, viewMode: '2D', resizeEnable: true, mapStyle: style.value });
    applyMapMode();
    const current = map;
    timer = setTimeout(() => { if (map === current) failed(Error('地图加载超时，请联网后重试。')); }, 25000);
    map.on('complete', () => { if (map !== current || disposed) return; clearTimeout(timer); state.value = 'amap'; });
    if (props.edit) map.on('click', event => picked(event.lnglat));
    await renderPins(true);
  } catch (error) { if (at === revision) failed(error); }
}
async function search() {
  if (searching.value || query.value.trim().length < 2) return;
  const at = ++searchRevision; searching.value = true; candidates.value = []; searchStatus.value = '正在查找地点…';
  try {
    const result = await searchPlaces(query.value.trim());
    if (disposed || at !== searchRevision) return;
    candidates.value = result.poiList?.pois.filter(place => place.location) ?? [];
    searchStatus.value = candidates.value.length ? `找到 ${candidates.value.length} 个地点，请选择。` : '没有找到地点，请尝试城市＋场馆名。';
  } catch (error) { if (!disposed && at === searchRevision) searchStatus.value = error instanceof Error ? error.message : '地点搜索失败，请重试。'; }
  finally { if (at === searchRevision) searching.value = false; }
}
async function choose(place: NonNullable<SearchResult['poiList']>['pois'][number]) {
  if (!place.location) return;
  const point: Point = { lng: place.location.getLng(), lat: place.location.getLat(), system: 'GCJ-02' };
  if (!validPoint(point)) return;
  emit('pick', point); emit('place', { name: place.name, address: [place.cityname, place.address].filter(Boolean).join(' '), point });
  searchStatus.value = `已选择 ${place.name}，保存资料后生效。`; candidates.value = [];
  if (map) map.setZoomAndCenter(17, [point.lng, point.lat]);
}
onMounted(() => { media = matchMedia('(prefers-color-scheme: dark)'); appearanceChanged(); media.addEventListener('change', appearanceChanged); sizeObserver = new ResizeObserver(() => map?.resize()); if (surface.value) sizeObserver.observe(surface.value); void start(); });
watch(() => props.entries, () => { void renderPins(); });
watch(() => props.point, () => { void renderPins(); });
watch(() => props.center, () => { if (props.edit && !props.point) void renderPins(true); });
watch(() => [props.selectedId, props.focusRequest], focusEntry);
watch(mapMode, applyMapMode);
watch(style, value => { if (mapMode.value === 'standard') map?.setMapStyle(value); });
onBeforeUnmount(() => { disposed = true; sizeObserver?.disconnect(); ++searchRevision; media?.removeEventListener('change', appearanceChanged); destroy(); });
</script>

<template>
  <div class="event-map" :data-map-provider="state === 'amap' ? 'amap' : undefined">
    <div class="map-mode-control" role="group" aria-label="地图模式"><button type="button" :aria-pressed="mapMode === 'standard'" @click="mapMode = 'standard'">标准</button><button type="button" :aria-pressed="mapMode === 'satellite'" @click="mapMode = 'satellite'">卫星</button></div>
    <div v-if="edit" class="map-search">
      <label>查找场馆或地址<input v-model="query" type="search" maxlength="100" placeholder="城市＋场馆名或详细地址" @keydown.enter.prevent="search" /></label>
      <button type="button" :disabled="searching || query.trim().length < 2" @click="search">{{ searching ? '查找中…' : '查找地点' }}</button>
      <p class="subtle" role="status">{{ searchStatus || '点击查找才发送关键词。选择地点会填写场馆、地址与标注，保存资料后生效。' }}</p>
      <ul v-if="candidates.length" class="list"><li v-for="(place, index) in candidates" :key="index"><button type="button" class="map-place-choice" @click="choose(place)">{{ place.name }}<small>{{ [place.cityname, place.address].filter(Boolean).join(' · ') }}</small></button></li></ul>
    </div>
    <div v-show="state !== 'error'" class="map-surface map-amap" :aria-label="title" :aria-busy="state === 'loading'" role="region"><div ref="surface" class="map-mount"></div></div>
    <p v-if="state === 'loading'" class="map-caption" role="status">正在打开高德地图…</p>
    <div v-else-if="state === 'error'" class="map-error" role="status"><p>{{ failure }}</p><p class="subtle">地点列表和已保存资料仍可使用。</p><button type="button" @click="start">重新加载地图</button></div>
    <p v-else class="map-caption"><span v-if="!edit"><b class="legend-dot city-pin"></b>城市参考点 <b class="legend-dot exact-pin"></b>场馆标注</span><span>高德地图 · 城市坐标 GeoNames</span></p>
    <div v-if="selection.length" class="map-selection" aria-live="polite">
      <div class="section-head"><h3>此处的 {{ selection.length }} 场演出</h3><button type="button" @click="selection = []">收起</button></div>
      <ul class="list"><li v-for="entry in selection" :key="entry.id"><a class="list-row" :href="entry.href">{{ entry.label }} <small>{{ entry.approximate ? '城市参考点' : '场馆标注' }}</small></a></li></ul>
    </div>
  </div>
</template>
