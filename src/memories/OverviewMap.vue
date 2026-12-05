<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import land from './data/map-land.json';
import type { Point } from './places';

export interface MapEntry { id: string; label: string; href: string; point: Point; approximate: boolean }
const props = defineProps<{ title: string; entries?: MapEntry[]; edit?: boolean; point?: Point | null; center?: Point }>();
const emit = defineEmits<{ pick: [point: Point] }>();
const surface = ref<HTMLElement | null>(null);
const selection = ref<MapEntry[]>([]);
let map: L.Map | undefined;
let pins: L.LayerGroup | undefined;
const maxBounds = L.latLngBounds([-70, -180], [83, 180]);
const mapPoint = ({ lat, lng }: Point): L.LatLngTuple => [lat, lng];

function pick(location: L.LatLng) {
  const { lat, lng } = location.wrap();
  emit('pick', { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) });
}

function drawPins() {
  if (!map || !pins) return;
  pins.clearLayers();
  selection.value = [];
  if (props.edit) {
    const point = props.point ?? props.center;
    if (point && props.point) {
      const pin = L.marker(mapPoint(point), { draggable: true, title: '场馆标注，可拖动',
        icon: L.divIcon({ className: 'venue-pin', iconSize: [20, 20], iconAnchor: [10, 10] }) });
      pin.on('dragend', () => pick(pin.getLatLng())).addTo(pins);
    }
    return;
  }
  const groups = new Map<string, MapEntry[]>();
  for (const entry of props.entries ?? []) {
    const key = `${entry.point.lat},${entry.point.lng}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
  }
  const bounds = L.latLngBounds([]);
  for (const items of groups.values()) {
    const point = mapPoint(items[0].point);
    bounds.extend(point);
    const cityOnly = items.every(item => item.approximate);
    const count = document.createElement('span');
    count.textContent = String(items.length);
    const title = `${items[0].label}${items.length > 1 ? `等 ${items.length} 场` : ''}${cityOnly ? ' · 城市参考点' : ''}`;
    L.marker(point, { title, alt: title, icon: L.divIcon({ html: count,
      className: `concert-pin ${cityOnly ? 'city-pin' : 'exact-pin'}`, iconSize: [30, 30], iconAnchor: [15, 15] }) })
      .on('click', () => { selection.value = items; }).addTo(pins);
  }
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 8, animate: false });
  else map.setView([34, 108], 4, { animate: false });
}

function centerEditor() {
  const point = props.point ?? props.center;
  if (props.edit && point) map?.setView(mapPoint(point), 8, { animate: false });
}

onMounted(() => {
  if (!surface.value) return;
  const instance = L.map(surface.value, { attributionControl: false, scrollWheelZoom: false,
    minZoom: 1, maxZoom: 16, maxBounds, maxBoundsViscosity: 1,
    zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([34, 108], 4);
  map = instance;
  L.geoJSON(land as GeoJSON.GeoJsonObject, { interactive: false,
    style: { className: 'map-land', color: '#a2a594', weight: 1, fillColor: '#eeeee1', fillOpacity: 1 } }).addTo(instance);
  pins = L.layerGroup().addTo(instance);
  if (props.edit) instance.on('click', (event: L.LeafletMouseEvent) => pick(event.latlng));
  instance.invalidateSize({ animate: false });
  drawPins();
  centerEditor();
});
watch(() => [props.entries, props.point], drawPins);
watch(() => props.center, centerEditor);
onBeforeUnmount(() => { map?.stop(); map?.remove(); map = undefined; });
</script>

<template>
  <div class="event-map">
    <div ref="surface" class="map-surface" :aria-label="title" role="region"></div>
    <p class="map-caption"><span v-if="!edit"><b class="legend-dot city-pin"></b>城市参考点 <b class="legend-dot exact-pin"></b>场馆标注</span><span>底图 Natural Earth · 城市坐标 GeoNames（CC BY 4.0）</span></p>
    <div v-if="selection.length" class="map-selection" aria-live="polite">
      <div class="section-head"><h3>此处的 {{ selection.length }} 场演出</h3><button type="button" @click="selection = []">收起</button></div>
      <ul class="list"><li v-for="entry in selection" :key="entry.id"><a class="list-row" :href="entry.href">{{ entry.label }} <small>{{ entry.approximate ? '城市参考点' : '场馆标注' }}</small></a></li></ul>
    </div>
  </div>
</template>
