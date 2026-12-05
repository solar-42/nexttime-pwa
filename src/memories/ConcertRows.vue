<script setup lang="ts">
import { concertName, concertType, type Concert } from './catalog';
import Icon from './Icon.vue';
defineProps<{ concerts: Concert[]; selectedId?: string; locatableIds?: string[] }>();
defineEmits<{ locate: [id: string] }>();
</script>
<template>
  <ol class="list concert-list">
    <li v-for="concert in concerts" :key="concert.id" :class="{ 'selected-record': selectedId === concert.id }">
      <a :href="`#concert/${concert.id}`" class="list-row" :aria-current="selectedId === concert.id ? 'true' : undefined">
        <time class="concert-date" :datetime="concert.date"><strong>{{ concert.date.length === 10 ? concert.date.slice(5).replace('-', '.') : concert.date.length === 7 ? concert.date.slice(5) + '月' : '日期待补充' }}</strong><span>{{ concert.date.slice(0, 4) }}</span></time>
        <div class="grow"><strong>{{ concertName(concert) }}</strong><p>{{ concert.location }} · {{ concertType(concert) }}<template v-if="concert.songs.length"> · {{ concert.songs.length }} 首歌</template><template v-if="concert.links.length"> · 有现场资料</template></p></div>
        <Icon name="chevron-right" />
      </a>
      <button v-if="locatableIds?.includes(concert.id)" class="locate-record" type="button" :aria-label="`在地图定位 ${concertName(concert)}`" @click="$emit('locate', concert.id)"><Icon name="map-pin" />定位</button>
    </li>
  </ol>
</template>
