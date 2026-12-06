<script setup lang="ts">
import {ref} from 'vue';
import type {PublicationView} from '../../../shared/sharing/contracts';
const props=defineProps<{view:PublicationView;assetUrl:(id:string)=>string}>();
const playing=ref<string[]>([]);const failed=ref<string[]>([]);
const labels:Record<string,string>={plan:'出发前',travel:'在路上',show:'演出现场',after:'演出之后',other:'其他片段',unknown:'未注明',physical:'线下演出',online:'线上演出',hybrid:'线上线下',scheduled:'已公布',completed:'已结束',cancelled:'已取消',postponed:'已延期',partial:'部分歌单',complete:'完整歌单',concert:'巡演专场',festival:'音乐节',commercial_gala:'晚会商演'};
const label=(value:string|null)=>value?labels[value]??value:'';
const asset=(id:string)=>props.view.assets.find(a=>a.id===id);
</script>
<template>
 <article class="share-reader panel">
  <h2>{{ view.title }}</h2><p>{{ view.publisher.displayName }}</p><p v-if="view.summary">{{ view.summary }}</p>
  <section class="background"><h3>演出背景</h3><p>{{ view.event.title }}</p><p>{{ [view.event.date,view.event.country,view.event.region,view.event.city,view.event.venue,label(view.event.type)].filter(Boolean).join(' · ') }}</p>
   <p v-if="view.background.artists.length">{{ view.background.artists.join(' / ') }}</p>
   <p v-if="view.background.address">{{ view.background.address }}</p><p v-if="view.background.coordinates">坐标：{{ view.background.coordinates }}</p>
   <a v-if="view.background.mapUrl" :href="view.background.mapUrl" target="_blank" rel="noopener noreferrer">打开演出地图</a>
   <p v-if="view.background.startsAt">{{ view.background.startsAt }} {{ view.background.timeZone }}</p>
   <p class="subtle">{{ [view.background.originalType,label(view.background.status),label(view.background.mode),label(view.background.setlistStatus)].filter(Boolean).join(' · ') }}</p>
   <ol v-if="view.background.songs.length"><li v-for="(song,i) in view.background.songs" :key="i">{{ song }}</li></ol>
   <p v-for="link in view.background.links" :key="link.url"><a :href="link.url" target="_blank" rel="noopener noreferrer">{{ link.title }}</a></p>
  </section>
  <section v-for="fragment in view.fragments" :key="fragment.id" class="fragment">
   <h3 v-if="fragment.title.trim()">{{ fragment.title }}</h3><p v-if="fragment.dateTime||fragment.place" class="subtle">{{ [fragment.dateTime,fragment.timeZone,fragment.place].filter(Boolean).join(' · ') }}</p><p class="subtle">{{ label(fragment.stage) }}</p><p class="prose">{{ fragment.text }}</p>
   <div class="media"><figure v-for="id in fragment.assetIds" :key="id">
    <p v-if="failed.includes(id)" role="status">此素材暂时无法显示，请下载副本检查。</p>
    <img v-else-if="asset(id)?.kind==='photo'" :src="assetUrl(id)" :alt="asset(id)?.description" loading="lazy" @error="failed.push(id)" />
    <video v-else-if="playing.includes(id)" :src="assetUrl(id)" controls playsinline preload="metadata" @error="failed.push(id)" />
    <button v-else type="button" @click="playing.push(id)">加载视频 · {{ asset(id)?.description }}</button>
    <figcaption v-for="(caption,i) in fragment.captions.filter(c=>c.assetId===id&&c.text)" :key="`caption-${i}`">{{ caption.text }}</figcaption>
    <figcaption v-for="(credit,i) in asset(id)?.credits" :key="i">{{ credit }}</figcaption>
   </figure></div>
   <p v-for="link in fragment.links" :key="link.url"><a :href="link.url" target="_blank" rel="noopener noreferrer">{{ link.title }}</a></p>
   <p v-for="(credit,i) in fragment.credits" :key="i" class="subtle">{{ credit }}</p>
  </section>
  <section><h3>来源署名</h3><p>{{ view.background.authors.join('、') }}</p><p v-for="(credit,i) in view.background.credits" :key="i" class="subtle">{{ credit }}</p></section>
 </article>
</template>
<style scoped>
.share-reader{overflow-wrap:anywhere}.fragment,.background{padding:16px 0;border-bottom:1px solid var(--line,#ddd)}.prose{white-space:pre-wrap}.media{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px}figure{margin:0}img,video{display:block;max-width:100%;max-height:520px;object-fit:contain;border-radius:10px}figcaption{font-size:.85rem;margin-top:6px}
</style>
