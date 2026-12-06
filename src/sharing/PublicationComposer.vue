<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,shallowRef,toRaw,watch} from 'vue';
import {initialSelection,readPublicationSource,type PublicationSource} from './source';
import {newDraft,invalidateConsent,confirmDraft,canExport,selectionHash,type PublishDraft} from './publish-state';
import {SharingDraftStore,type DraftSummary} from './draft-store';
import {preparePublication,readPrepared} from './prepare';
import {download} from '../memories/transfer';
import ShareCard from './components/ShareCard.vue';
import ShareReader from './components/ShareReader.vue';
const props=defineProps<{initialFile?:File}>();const emit=defineEmits<{busy:[value:boolean]}>();
const store=new SharingDraftStore();const source=shallowRef<PublicationSource>();const draft=ref<PublishDraft>();const drafts=ref<DraftSummary[]>([]);
const previewReady=ref(false);const recoveryDraft=ref<PublishDraft>();
const busy=ref(false),error=ref(''),message=ref(''),phase=ref(''),progress=ref<number>(),confirmed=ref(false);
let controller:AbortController|undefined;let disposed=false;let urls:Record<string,string>={};
const section=ref<HTMLElement>();
const c=computed(()=>source.value?.archive.manifest.content.private.content);
const memory=computed(()=>c.value?.memories.find((m:any)=>m.id===draft.value?.selection.memoryId));
const available=computed(()=>{const s=draft.value?.selection;if(!s)return [];const ids=new Set([...memory.value.fragments.filter((f:any)=>s.fragmentIds.includes(f.id)).flatMap((f:any)=>f.media),...(s.includePendingMedia?memory.value.pendingMedia:[])].map((r:any)=>r.assetId));return c.value.assets.filter((a:any)=>ids.has(a.id));});
const photos=computed(()=>available.value.filter((a:any)=>a.kind==='photo'&&draft.value?.selection.assetIds.includes(a.id)));
const prepared=computed(()=>previewReady.value?draft.value?.prepared:null);const exportable=computed(()=>!!draft.value&&canExport(draft.value));
const assetUrl=(id:string)=>urls[id]??'';
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
function release(){previewReady.value=false;for(const url of Object.values(urls))URL.revokeObjectURL(url);urls={};}
function changed(){if(draft.value){draft.value=invalidateConsent({...toRaw(draft.value),selection:clone(draft.value.selection)});confirmed.value=false;release();}}
watch(()=>draft.value?selectionHash(draft.value.selection):null,(value,previous)=>{if(value!==previous&&draft.value?.prepared&&draft.value.preparedSelectionHash!==value)changed();},{flush:'sync'});
function reconcile(){const s=draft.value!.selection;const allowed=new Set(available.value.map((a:any)=>a.id));s.assetIds=s.assetIds.filter(id=>allowed.has(id));const photoIds=new Set(photos.value.map((a:any)=>a.id));if(s.coverAssetId&&!photoIds.has(s.coverAssetId))s.coverAssetId=null;if(s.publisher.avatarAssetId&&!photoIds.has(s.publisher.avatarAssetId))s.publisher.avatarAssetId=null;s.extraPreviewAssetIds=s.extraPreviewAssetIds.filter(id=>photoIds.has(id)&&id!==s.coverAssetId);}
async function task(operation:(signal:AbortSignal)=>Promise<void>){if(busy.value)return;error.value='';message.value='';busy.value=true;emit('busy',true);controller=new AbortController();try{await operation(controller.signal);}catch(reason){if(!disposed)error.value=controller.signal.aborted?'已取消；原文件和已保存草稿保留。':reason instanceof Error?reason.message:'操作未完成，请重试。';}finally{controller=undefined;if(!disposed){busy.value=false;emit('busy',false);progress.value=undefined;}}}
async function refresh(){drafts.value=await store.list();}
async function accept(file:File){await task(async signal=>{phase.value='正在校验本机文件';const parsed=await readPublicationSource(file,signal);signal.throwIfAborted();release();recoveryDraft.value=undefined;source.value=parsed;draft.value=newDraft(parsed,initialSelection(parsed));confirmed.value=false;});}
async function selectFile(event:Event){const input=event.target as HTMLInputElement;const file=input.files?.[0];if(file)await accept(file);input.value='';}
function switchMemory(){draft.value!.selection=initialSelection(source.value!,draft.value!.selection.publisher.displayName,draft.value!.selection.memoryId);changed();}
async function prepare(){await task(async signal=>{changed();reconcile();const d=draft.value!;const snapshot=clone(d.selection);const result=await preparePublication(source.value!,snapshot,d.namespace,signal,(text,fraction)=>{phase.value=text;progress.value=fraction;});signal.throwIfAborted();d.prepared=result;d.selectionHash=selectionHash(snapshot);d.preparedSelectionHash=d.selectionHash;await loadUrls(signal);message.value='请检查下方卡片和完整阅读预览。尚未上传或公开。';});}
async function loadUrls(signal:AbortSignal){release();const archive=await readPrepared(draft.value!.prepared!,signal);signal.throwIfAborted();for(const a of archive.manifest.content.private.content.assets)urls[a.id]=URL.createObjectURL(archive.blobs[`private/${a.blobSha256}`]);previewReady.value=true;}
function consent(){if(!draft.value)return;if(confirmed.value)draft.value=confirmDraft(draft.value);else draft.value.confirmedHash=null;}
async function save(){await task(async signal=>{const d=toRaw(draft.value!);const value={...d,selection:clone(d.selection),prepared:d.prepared?{...toRaw(d.prepared),preview:clone(d.prepared.preview)}:null,updatedAt:new Date().toISOString()};const warning=await store.save(value,source.value!.original,signal);await refresh();message.value=warning||'草稿已保存到本机。未上传或公开。';});}
async function open(id:string){await task(async signal=>{const d=await store.load(id);if(!d)throw Error('草稿已不存在。');let original:PublicationSource;try{original=await store.source(id,signal);}catch(reason){if(!signal.aborted)recoveryDraft.value=d;throw reason;}signal.throwIfAborted();release();recoveryDraft.value=undefined;source.value=original;draft.value={...d,confirmedHash:null,publisherId:null};confirmed.value=false;if(d.prepared)await loadUrls(signal);message.value='已恢复草稿；下载公开副本前请重新确认。';});}
async function remove(id:string){if(!confirm('删除这份本机发布草稿？原回忆不会删除。'))return;await task(async()=>{const warning=await store.remove(id);if(recoveryDraft.value?.id===id)recoveryDraft.value=undefined;if(draft.value?.id===id){release();draft.value=undefined;source.value=undefined;}await refresh();message.value=warning||'已删除本机草稿。';});}
async function restoreSource(event:Event){const input=event.target as HTMLInputElement;const file=input.files?.[0];input.value='';if(!file||!recoveryDraft.value)return;await task(async signal=>{const d=toRaw(recoveryDraft.value!);await store.save({...d,confirmedHash:null,publisherId:null},file,signal);const original=await readPublicationSource(file,signal);signal.throwIfAborted();release();source.value=original;draft.value={...d,confirmedHash:null,publisherId:null};confirmed.value=false;recoveryDraft.value=undefined;if(d.prepared)await loadUrls(signal);message.value='原文件已重新关联；请重新检查并确认公开内容。';});}
async function exportFile(){await task(async signal=>{if(!draft.value||!canExport(draft.value))throw Error('请先确认当前公开内容。');await readPrepared(draft.value.prepared!,signal);signal.throwIfAborted();download(draft.value.prepared!.file);message.value='公开副本已下载；尚未上传网站。';});}
function unload(event:BeforeUnloadEvent){if(busy.value){event.preventDefault();}}
onMounted(()=>{void refresh().catch(()=>error.value='无法读取本机草稿。');if(props.initialFile)void accept(props.initialFile);window.addEventListener('beforeunload',unload);});
onUnmounted(()=>{disposed=true;controller?.abort();release();store.close();window.removeEventListener('beforeunload',unload);emit('busy',false);});
</script>
<template>
 <section ref="section" class="publication-composer">
  <a class="back" href="#memories">‹ 回忆</a><h1 class="journal-title">准备公开回忆</h1>
  <p>先选出愿意分享的片段，再看看别人会读到什么。原文件留在本机。</p>
  <p class="source-note">当前阶段可保存草稿、下载公开副本；网站上传与公开广场尚未开放。</p>
  <p v-if="error" class="error" role="alert">{{ error }}</p><p v-if="message" role="status">{{ message }}</p>
  <div v-if="busy" class="panel"><p role="status">{{ phase || '正在保存或读取草稿…' }}</p><progress aria-label="公开副本处理进度" :value="progress" max="1"></progress><button type="button" @click="controller?.abort()">取消</button></div>
  <div v-if="recoveryDraft" class="panel"><p>重新关联“{{ recoveryDraft.selection.title }}”的原文件。仅接受内容完全一致的文件。</p><label>重新选择原文件<input type="file" accept=".nexttime,.json" :disabled="busy" @change="restoreSource" /></label><button type="button" :disabled="busy" @click="recoveryDraft=undefined">取消重新关联</button></div>
  <div class="panel"><label>选择 NextTime 文件<input type="file" accept=".nexttime,.json" :disabled="busy" @change="selectFile" /></label><p class="subtle">文件上限 100 MiB。可先在回忆详情中导出整场回忆。</p></div>
  <form v-if="draft&&source&&!prepared" class="panel publication-form" @submit.prevent="prepare">
   <fieldset :disabled="busy"><legend>公开范围</legend>
    <label>回忆<select v-model="draft.selection.memoryId" @change="switchMemory"><option v-for="m in c.memories" :key="m.id" :value="m.id">{{ c.events.find((e:any)=>e.id===m.eventId)?.fields.title }} · {{ c.authors.find((a:any)=>a.id===m.authorId)?.displayName }}</option></select></label>
    <p v-if="source.legacy" class="subtle">旧版文件：来源署名未经验证。</p><p class="subtle">外部文件默认不选片段；署名不等于已认证的发布者。</p>
    <label v-for="f in memory.fragments" :key="f.id" class="choice"><input v-model="draft.selection.fragmentIds" data-fragment type="checkbox" :value="f.id" @change="reconcile" /><span><strong v-if="f.title">{{ f.title }}</strong>{{ f.text || '媒体片段' }}<small>{{ f.media.length }} 项素材</small></span></label>
    <label v-if="memory.note" class="choice"><input v-model="draft.selection.includeNote" type="checkbox" /><span>将备忘作为一个公开片段：{{ memory.note }}</span></label>
    <label v-if="memory.pendingMedia.length" class="choice"><input v-model="draft.selection.includePendingMedia" type="checkbox" @change="reconcile" />选择待整理素材</label>
    <label class="choice"><input v-model="draft.selection.keepExactTime" type="checkbox" />保留片段具体时间（默认仅日期）</label>
    <label class="choice"><input v-model="draft.selection.keepFragmentPlace" type="checkbox" />保留片段地点（默认不公开）</label>
    <template v-if="available.length"><h2>选择媒体</h2><p class="subtle">逐项勾选；照片会重新编码，视频会重新封装。画面、声音、正文中的私人信息仍需你检查。</p>
     <label v-for="a in available" :key="a.id" class="choice"><input v-model="draft.selection.assetIds" type="checkbox" :value="a.id" @change="reconcile" /><span>{{ a.kind==='photo'?'照片':'视频' }} · {{ a.name }} · {{ (a.bytes/1024/1024).toFixed(2) }} MiB</span></label>
    </template>
    <h2>公开卡片</h2><label>标题<input v-model="draft.selection.title" required maxlength="160" /></label><label>简介<textarea v-model="draft.selection.summary" maxlength="500" rows="3"></textarea></label><label>公开昵称<input v-model="draft.selection.publisher.displayName" required maxlength="60" /></label>
    <label>封面<select aria-label="封面" v-model="draft.selection.coverAssetId" @change="reconcile"><option :value="null">不设置封面</option><option v-for="a in photos" :key="a.id" :value="a.id">{{ a.name }}</option></select></label>
    <label>公开头像<select aria-label="公开头像" v-model="draft.selection.publisher.avatarAssetId"><option :value="null">不设置头像</option><option v-for="a in photos" :key="a.id" :value="a.id">{{ a.name }}</option></select></label>
    <fieldset v-if="photos.length"><legend>补充图片（最多 3 张）</legend><label v-for="a in photos.filter((a:any)=>a.id!==draft!.selection.coverAssetId)" :key="a.id" class="choice"><input v-model="draft.selection.extraPreviewAssetIds" type="checkbox" :value="a.id" :disabled="draft.selection.extraPreviewAssetIds.length>=3&&!draft.selection.extraPreviewAssetIds.includes(a.id)" />{{ a.name }}</label></fieldset>
    <p class="subtle">演出背景、歌单、链接与来源署名会保留，完整显示在下一步。公开文件不含公共档案基线、私人标记和个人修正记录。</p>
    <div class="actions"><button class="primary" type="submit">准备公开预览</button><button type="button" @click="save">保存本机草稿</button></div>
   </fieldset>
  </form>
  <template v-if="prepared&&draft">
   <div class="preview-layout"><div><h2>广场卡片预览</h2><ShareCard :view="prepared.preview" :asset-url="assetUrl" /></div><div><h2>完整阅读预览</h2><ShareReader :view="prepared.preview" :asset-url="assetUrl" /></div></div>
   <div class="panel"><p>此文件只含上述公开内容。已移除照片文件元数据及视频容器描述性元数据；画面、声音、文字和来源说明没有自动脱敏。</p><p>公开文件不含公共档案基线；公开后他人可保存和再传播，网站撤回无法收回他人副本。</p>
    <label class="choice"><input v-model="confirmed" data-consent type="checkbox" :disabled="busy" @change="consent" />我已检查全部预览，确认有权分享，并同意这些内容进入公开副本。</label>
    <div class="actions"><button type="button" :disabled="busy" @click="changed">返回修改</button><button type="button" :disabled="busy" @click="save">保存本机草稿</button><button class="primary" type="button" :disabled="busy||!exportable" @click="exportFile">下载公开副本</button></div>
   </div>
  </template>
  <section v-if="drafts.length" class="panel"><h2>本机发布草稿</h2><ul class="draft-list"><li v-for="d in drafts" :key="d.id"><span>{{ d.selection.title }}</span><button type="button" :disabled="busy" @click="open(d.id)">继续编辑</button><button type="button" :disabled="busy" @click="remove(d.id)">删除草稿</button></li></ul><p class="subtle">重置应用会清除这些本机草稿，不会撤回网站上的分享。</p></section>
 </section>
</template>
<style scoped>
.publication-composer{width:min(1100px,100%);margin-inline:auto}.publication-form{max-width:760px}.publication-form fieldset{border:0;padding:0;min-width:0}.publication-form label{display:grid;gap:7px;margin:14px 0}.publication-composer .choice{display:flex;gap:10px;align-items:flex-start;overflow-wrap:anywhere}.choice input{width:auto;flex:none;margin-top:5px}.choice span{white-space:pre-wrap;max-height:180px;overflow:auto}.choice small{display:block}.publication-form input:not([type=checkbox]),select,textarea{width:100%}.preview-layout{display:grid;gap:24px;grid-template-columns:minmax(230px,1fr) minmax(0,2fr)}progress{width:100%;accent-color:var(--accent,#375549)}.draft-list{list-style:none;padding:0}.draft-list li{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 0}.draft-list span{flex:1}.actions{flex-wrap:wrap}@media(max-width:760px){.preview-layout{grid-template-columns:1fr}}
</style>
