<script setup lang="ts">
import {onMounted,onUnmounted,ref} from 'vue';
import {mediaDirectory,outputIdPattern,removeInterruptedOutputs} from './storage';
const props = defineProps<{ updating: boolean }>();
interface Report{id:string;filename:string;sourceName:string;sourceBytes:number;bytes:number;sourceDuration:number;duration:number;width:number;height:number;audioTracks:number;skippedAudioTracks?:number;elapsedSeconds:number;createdAt:string}
const file=ref<File>();const resolution=ref<720|1080>(720);const busy=ref(false);const progress=ref(0);const status=ref('仅在本机压缩，不上传源文件或输出。');const reports=ref<Report[]>([]);const playback=ref('');let worker:Worker|undefined;
type Failure = { message: string; stage: string; source?: string };
const failure = ref<Failure>();
const storageWarning = ref('');
defineExpose({ busy });
const size=(n:number)=>(n/1048576).toFixed(1)+' MiB';
async function folder(){return (await navigator.storage.getDirectory()).getDirectoryHandle(mediaDirectory,{create:true});}
async function restore(){
 try{
  const dir=await folder();const names:string[]=[];const ids=new Set<string>();const list:Report[]=[];
  for await(const name of (dir as FileSystemDirectoryHandle & {keys():AsyncIterable<string>}).keys())names.push(name);
  await removeInterruptedOutputs(dir,names);
  for(const name of names){
   if(!name.endsWith('.json'))continue;
   const id=name.slice(0,-5);if(!outputIdPattern.test(id)||ids.has(id))continue;
   try{
    const report:Report=JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text());
    if(report.id!==id||report.filename!==`${id}.mp4`||typeof report.createdAt!=='string'||typeof report.sourceName!=='string')continue;
    if(![report.duration,report.elapsedSeconds,report.sourceBytes,report.bytes,report.width,report.height].every(n=>Number.isFinite(n)&&n>0))continue;
    if((await (await dir.getFileHandle(report.filename)).getFile()).size!==report.bytes)continue;
    list.push(report);ids.add(id);
   }catch{}
  }
  reports.value=list.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  storageWarning.value = '';
 }catch{storageWarning.value='此浏览器无法打开本地媒体存储。';}
}
function select(event:Event){file.value=(event.target as HTMLInputElement).files?.[0];}
function finish() {
 busy.value = false;
 worker?.terminate();
 worker = undefined;
}
function start() {
 if (!file.value || busy.value || props.updating) return;
 busy.value = true;
 progress.value = 0;
 failure.value = undefined;
 status.value = '前台处理中，请保持页面打开。锁屏或关闭可能需要重做当前视频。';
 const workerFailed = () => {
  failure.value = { stage: '启动或运行处理进程', message: '处理进程意外停止，请重新选择文件再试。' };
  status.value = '';
  finish();
  void restore();
 };
 try {
  worker = new Worker(new URL('./convert.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({data}) => {
   if (data.type === 'progress') {
    progress.value = data.progress;
    return;
   }
   if (data.type === 'done') {
    status.value = '副本已落盘并校验时长和音轨；请播放检查画质、颜色及音画同步。';
   } else if (data.type === 'cancelled') {
    status.value = data.message;
   } else if (data.type === 'error') {
    status.value = '';
    failure.value = data;
   } else {
    return;
   }
   finish();
   void restore();
  };
  worker.onerror = (event) => {
   event.preventDefault();
   workerFailed();
  };
  worker.onmessageerror = workerFailed;
  worker.postMessage({ type: 'convert', file: file.value, resolution: resolution.value });
 } catch {
  workerFailed();
 }
}
function cancel(){status.value='正在取消并清理未完成输出…';worker?.postMessage({type:'cancel'});}
async function play(report:Report){try{if(playback.value)URL.revokeObjectURL(playback.value);const data=await (await (await folder()).getFileHandle(report.filename)).getFile();playback.value=URL.createObjectURL(data);}catch{status.value='本地副本不可读取，请重新处理源文件。';}}
onMounted(restore);onUnmounted(()=>{worker?.terminate();if(playback.value)URL.revokeObjectURL(playback.value);});
</script>
<template><section class="card" aria-labelledby="media-title"><p class="eyebrow">05 / 客户端算力验证</p><h2 id="media-title">视频压缩实验</h2><p>选择一段视频，在当前设备生成 MP4/H.264/AAC 回看副本。先测试短片，再测试完整演出素材。</p><label for="media-file">本地视频</label><input id="media-file" type="file" accept="video/*" :disabled="busy || updating" @change="select"><label for="media-resolution">输出规格</label><select id="media-resolution" v-model="resolution" :disabled="busy || updating"><option :value="720">720p · 2.5 Mbps</option><option :value="1080">1080p · 4.5 Mbps</option></select><p class="fine">最高 30 fps；音频 128 kbps。保留完整时长，实际体积与画质以输出为准。HDR、长视频及 iPhone 真机仍需分别验收。</p><div class="draft-actions"><button class="primary" :disabled="busy || !file || updating" @click="start">开始本机压缩</button><button v-if="busy" @click="cancel">取消</button></div><progress v-if="busy" :value="progress" max="1" aria-label="转码进度"></progress><p v-if="!failure" role="status">{{status}}</p>
<div v-else class="media-failure" role="alert">
  <strong>压缩失败 · {{ failure.stage }}</strong>
  <p>{{ failure.message }}</p>
  <p v-if="failure.source">{{ failure.source }}</p>
</div>
<p v-if="storageWarning" class="fine">{{ storageWarning }}</p><p class="fine">此页是单文件实验：保留已完成输出；中途关闭后需重新选择源文件。尚未实现持久批量源文件队列。</p><div v-for="report in reports" :key="report.id" class="media-result"><strong>{{report.sourceName}}</strong><p>{{size(report.sourceBytes)}} → {{size(report.bytes)}} · {{report.width}}×{{report.height}} · {{report.duration.toFixed(2)}} 秒 · 处理 {{report.elapsedSeconds.toFixed(1)}} 秒</p><p v-if="report.skippedAudioTracks" class="fine">回看副本保留 1 条 AAC 音轨，另 {{ report.skippedAudioTracks }} 条不兼容的音轨未纳入副本。</p><button @click="play(report)">播放本机副本</button></div><video v-if="playback" :src="playback" controls playsinline preload="metadata" style="width:100%;max-height:440px;margin-top:1rem"></video><a v-if="playback" :href="playback" download="nexttime-preview.mp4">下载当前副本</a></section></template>
