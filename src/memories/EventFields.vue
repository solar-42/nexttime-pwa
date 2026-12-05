<script setup lang="ts">
import { computed, ref } from 'vue';
import { concertTypes, regionFor, sortPlaces } from './catalog';
import EventMap from './EventMap.vue';
import { cityPoint, validPoint, type Point } from './places';

export interface DetailsDraft { name: string; date: string; city: string; venue: string; note: string; mapUrl: string;
  address: string; type: string; region: string; lat: string; lng: string; coordinateSystem?: Point['system'] }
const draft = defineModel<DetailsDraft>({ required: true });
const props = defineProps<{ publicEdit?: boolean; regions?: string[] }>();
const shown = ref(false);
const center = computed(() => cityPoint(draft.value.city));
const point = computed(() => {
  if (!String(draft.value.lat).trim() || !String(draft.value.lng).trim()) return null;
  const value = { lat: Number(draft.value.lat), lng: Number(draft.value.lng), system: draft.value.coordinateSystem ?? 'WGS84' };
  return validPoint(value) ? value : null;
});
function updateRegion() {
  const region = regionFor(draft.value.city.trim().replace(/市$/, ''));
  if (region) draft.value.region = region;
}
const places = computed(() => sortPlaces(['天津', '西藏', '甘肃', '青海', '黑龙江', '吉林', '宁夏', '香港', '澳门', '台湾', ...props.regions ?? []]));
</script>

<template>
  <label>演出名称 <small>必填</small><input v-model="draft.name" required maxlength="160" placeholder="给这场演出起个名字" /></label>
  <div class="selects">
    <label>日期<input v-model="draft.date" type="date" :required="publicEdit" /></label>
    <label>城市<input v-model="draft.city" maxlength="80" :required="publicEdit" @change="updateRegion" /></label>
    <label>演出类型<select aria-label="演出类型" v-model="draft.type" :required="publicEdit"><option value="">未分类</option><option v-for="type in concertTypes" :key="type">{{ type }}</option></select></label>
  </div>
  <label>省级地区或国家<input v-model="draft.region" maxlength="80" list="event-region-suggestions" /></label>
  <datalist id="event-region-suggestions"><option v-for="place in places" :key="place" :value="place" /></datalist>
  <div class="selects"><label>场馆<input v-model="draft.venue" maxlength="160" /></label><label>详细地址<input v-model="draft.address" maxlength="250" /></label></div>
  <label>地图链接<input v-model="draft.mapUrl" type="url" maxlength="3000" placeholder="可选，粘贴地点链接" /></label>
  <div class="actions"><button type="button" :aria-expanded="shown" @click="shown = !shown">{{ shown ? '收起标注地图' : '在地图上标注' }}</button><button v-if="draft.lat || draft.lng" type="button" @click="draft.lat = ''; draft.lng = ''">清除场馆标注</button></div>
  <template v-if="shown">
    <p class="subtle">点击地图放置标注，拖动标注可微调。已有坐标也可以直接填写，请选择相应坐标系。</p>
    <EventMap title="场馆标注地图" edit :point="point" :center="center" :query="[draft.city, draft.address || draft.venue].filter(Boolean).join(' ')" @pick="({ lat, lng, system }) => { draft.lat = String(lat); draft.lng = String(lng); draft.coordinateSystem = system; }" @place="place => { draft.venue = place.name; draft.address = place.address; }" />
    <label>坐标系<select v-model="draft.coordinateSystem"><option value="WGS84">WGS84（GPS／原有坐标）</option><option value="GCJ-02">GCJ-02（高德选点）</option></select></label>
    <div class="selects"><label>纬度<input v-model="draft.lat" type="number" step="any" min="-90" max="90" /></label><label>经度<input v-model="draft.lng" type="number" step="any" min="-180" max="180" /></label></div>
  </template>
  <p v-else-if="point" class="subtle">场馆标注 · {{ point.lat }}, {{ point.lng }} · {{ point.system }}</p>
  <label v-if="!publicEdit">个人备忘<textarea v-model="draft.note" maxlength="10000" rows="4" placeholder="想记下什么？"></textarea></label>
</template>
