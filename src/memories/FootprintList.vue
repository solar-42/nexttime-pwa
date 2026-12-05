<script setup lang="ts">
import type { MemoryEntry } from './store';
import { amapLink } from '../amap/coordinates';
import MemoryRows from './MemoryRows.vue';
import Icon from './Icon.vue';
defineProps<{ groups: [string, MemoryEntry[]][]; selectedIds: string[]; locatableIds: string[]; missingCount: number }>();
defineEmits<{ locate: [id: string] }>();
</script>
<template>
  <div class="footprint-list master-pane" aria-label="足迹地点列表">
    <p v-if="missingCount" class="source-note">{{ missingCount }} 场暂无坐标，仍可打开回忆。</p>
    <div v-for="[place, items] in groups" :key="place" class="panel">
      <div class="section-head"><h2>{{ place }}</h2><a v-if="place !== '地点待补充'" :href="amapLink(place) ?? undefined" target="_blank" rel="noopener noreferrer">高德地图 <Icon name="arrow-up-right" /></a></div>
      <MemoryRows :entries="items" :selected-ids="selectedIds" :locatable-ids="locatableIds" @locate="$emit('locate', $event)" />
    </div>
  </div>
</template>
