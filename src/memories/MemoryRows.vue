<script setup lang="ts">
import type { MemoryEntry } from './store';
import Icon from './Icon.vue';
defineProps<{ entries: MemoryEntry[]; selectedIds?: string[]; locatableIds?: string[] }>();
defineEmits<{ locate: [id: string] }>();
</script>
<template>
  <ul class="list memory-list">
    <li v-for="{event, memory} in entries" :key="event.id" :class="{ 'selected-record': selectedIds?.includes(event.id) }">
      <a :href="`#memory/${event.id}`" class="list-row" :aria-current="selectedIds?.includes(event.id) ? 'location' : undefined">
        <span class="ledger-icon"><Icon name="book-open" /></span>
        <div class="grow"><strong>{{ event.name }}</strong><p>{{ [event.date, event.city, event.venue].filter(Boolean).join(' · ') || '日期与地点未填写' }}</p></div>
        <span v-if="memory.attendedInPerson" class="tag">去过现场</span><span v-else-if="memory.watchedOnline" class="tag">看过线上</span><span v-else-if="memory.wished" class="tag">想去</span>
        <Icon name="chevron-right" />
      </a>
      <button v-if="locatableIds?.includes(event.id)" class="locate-record" type="button" :aria-label="`在地图定位 ${event.name}`" @click="$emit('locate', event.id)"><Icon name="map-pin" />定位</button>
    </li>
  </ul>
</template>
