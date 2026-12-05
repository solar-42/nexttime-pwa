<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,useId} from 'vue';
import type {ReadShareResult} from './transfer';
const props=defineProps<{input:ReadShareResult;saving:boolean;error?:string}>();
const emit=defineEmits<{confirm:[];cancel:[]}>();
const dialog=ref<HTMLDialogElement>();const titleId=useId();
const allMedia=computed(()=>props.input.items.flatMap(item=>item.attachments));
const photos=computed(()=>allMedia.value.filter(a=>a.blob.type.startsWith('image/')).length);
const videos=computed(()=>allMedia.value.filter(a=>a.blob.type.startsWith('video/')).length);
const previews=allMedia.value.filter(a=>a.blob.type.startsWith('image/')).slice(0,6).map(a=>({name:a.name,url:URL.createObjectURL(a.blob)}));
onMounted(()=>dialog.value?.showModal());
onBeforeUnmount(()=>{dialog.value?.close();previews.forEach(p=>URL.revokeObjectURL(p.url));});
</script>
<template>
  <dialog ref="dialog" class="small-dialog archive-preview" :aria-labelledby="titleId" :closedby="saving ? 'none' : 'closerequest'" @cancel="saving && $event.preventDefault()" @close="emit('cancel')">
    <div class="dialog-heading"><h1 :id="titleId">导入预览</h1><button type="button" autofocus :disabled="saving" @click="dialog?.close()">取消</button></div>
    <p><strong>{{ input.original.name }}</strong></p>
    <p>{{ input.items.length }} 项演出或资料 · {{ photos }} 张照片 · {{ videos }} 个视频 · {{ (input.original.size/1024/1024).toFixed(2) }} MB</p>
    <p v-if="input.legacy" class="source-note">这是旧版 PWA 文字文件，导出时会自动升级为新版 .nexttime。</p>
    <p v-else class="source-note">文件完整性校验已通过。</p>
    <div v-if="previews.length" class="preview-images"><img v-for="preview in previews" :key="preview.url" :src="preview.url" :alt="preview.name" loading="lazy" /></div>
    <ul class="preview-items"><li v-for="item in input.items.slice(0,30)" :key="item.key"><strong>{{ item.content.title }}</strong><p>{{ [item.content.date,item.content.location].filter(Boolean).join(' · ') }}</p><p>{{ item.content.fragments.length }} 个片段<span v-if="item.content.note"> · 含备忘</span></p></li></ul>
    <p v-if="input.items.length>30">另有 {{ input.items.length-30 }} 项，确认后全部保存。</p>
    <p>将保存到本机的「收到的回忆」，不覆盖已有回忆或公共资料库，也不会上传到网站。完整原文件一并保留。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="actions"><button class="primary" type="button" :disabled="saving" @click="emit('confirm')">{{ saving ? '正在保存…' : '确认导入' }}</button></div>
  </dialog>
</template>
<style scoped>
.archive-preview {max-inline-size: min(44rem,calc(100vw - 2rem));max-block-size:calc(100dvh - 3rem);overflow:auto;overflow-wrap:anywhere;overscroll-behavior:contain;}
.archive-preview::backdrop {overflow:hidden;overscroll-behavior:contain;}
.preview-images {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.5rem;}
.preview-images img {inline-size:100%;aspect-ratio:1;object-fit:cover;border-radius:.5rem;}
.preview-items {padding-inline-start:1.25rem;}
.preview-items li {margin-block:1rem;}
.preview-items p {margin-block:.25rem;}
</style>
