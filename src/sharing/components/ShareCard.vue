<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import type {PublicationView} from '../../../shared/sharing/contracts';
const props=defineProps<{view:PublicationView;assetUrl:(id:string)=>string}>();
const failed=ref(false);watch(()=>props.view.coverAssetId,()=>failed.value=false);
const extras=computed(()=>props.view.extraPreviewAssetIds.filter(id=>id!==props.view.coverAssetId));
</script>
<template>
 <article class="share-card panel">
  <img v-if="view.coverAssetId&&!failed" class="cover" :src="assetUrl(view.coverAssetId)" alt="公开回忆封面" @error="failed=true" />
  <div v-else class="cover placeholder">{{ failed?'封面暂时无法显示':view.videoCount?'用影像留下现场':'用文字留下现场' }}</div>
  <div v-if="extras.length" class="extras"><img v-for="id in extras" :key="id" :src="assetUrl(id)" alt="补充预览图片" /></div>
  <h2>{{ view.title }}</h2><p v-if="view.summary">{{ view.summary }}</p>
  <p class="subtle"><img v-if="view.publisher.avatarAssetId" class="avatar" :src="assetUrl(view.publisher.avatarAssetId)" alt="公开头像" />{{ view.publisher.displayName }} · {{ view.event.date || '日期未注明' }}</p>
  <p class="subtle">{{ view.fragmentCount }} 个片段 · {{ view.photoCount }} 张照片 · {{ view.videoCount }} 个视频 · {{ (view.packageBytes/1024/1024).toFixed(2) }} MiB</p>
 </article>
</template>
<style scoped>
.share-card{overflow:hidden}.cover{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:12px}.placeholder{display:grid;place-items:center;background:var(--soft,#e5eee4);color:var(--ink,#243530)}.extras{display:flex;gap:8px;margin-top:8px}.extras img{width:calc((100% - 16px)/3);aspect-ratio:1;object-fit:cover;border-radius:8px}.avatar{width:28px;height:28px;border-radius:50%;vertical-align:middle;margin-right:8px}
</style>
