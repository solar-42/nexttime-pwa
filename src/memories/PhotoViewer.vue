<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,shallowRef} from 'vue';
import {download} from './transfer';
import {constrainPhoto,fitPhoto,zoomPhoto,type PhotoTransform} from './photo-view';

const emit=defineEmits<{change:[open:boolean]}>();
const dialog=ref<HTMLDialogElement>();
const stage=ref<HTMLElement>();
const photo=shallowRef<File>();
const url=ref('');const loaded=ref(false);const failed=ref(false);
const message=ref('');const sharing=ref(false);
const natural=ref({width:0,height:0});const viewport=ref({width:0,height:0});
const transform=ref<PhotoTransform>({scale:1,x:0,y:0});
const fitted=computed(()=>fitPhoto(natural.value.width,natural.value.height,viewport.value.width,viewport.value.height));
const bounds=computed(()=>({...viewport.value,imageWidth:fitted.value.width,imageHeight:fitted.value.height}));
const imageStyle=computed(()=>({width:`${fitted.value.width}px`,height:`${fitted.value.height}px`,
  transform:`translate(-50%, -50%) translate(${transform.value.x}px, ${transform.value.y}px) scale(${transform.value.scale})`}));
const pointers=new Map<number,{x:number;y:number}>();
let previous:{center:{x:number;y:number};distance:number}|undefined;
let observer:ResizeObserver|undefined;
let touchStart:{x:number;y:number;time:number}|undefined;
let lastTap:{x:number;y:number;time:number}|undefined;
let multiTouch=false;let lastPointerType='';

function reset(){transform.value={scale:1,x:0,y:0};}
function measure(){
  const box=stage.value?.getBoundingClientRect();if(!box)return;
  viewport.value={width:box.width,height:box.height};
  transform.value=constrainPhoto(transform.value,bounds.value);
}
function cleanup(){
  if(url.value)URL.revokeObjectURL(url.value);
  url.value='';photo.value=undefined;loaded.value=false;failed.value=false;
  pointers.clear();previous=undefined;lastTap=undefined;touchStart=undefined;multiTouch=false;
  message.value='';sharing.value=false;reset();emit('change',false);
}
function close(){dialog.value?.close();cleanup();}
function open(item:{name:string;blob:Blob}){
  cleanup();photo.value=new File([item.blob],item.name,{type:item.blob.type});
  url.value=URL.createObjectURL(item.blob);natural.value={width:0,height:0};
  dialog.value?.showModal();emit('change',true);void nextTick(measure);
}
function imageLoaded(event:Event){const image=event.target as HTMLImageElement;
  natural.value={width:image.naturalWidth,height:image.naturalHeight};loaded.value=true;failed.value=false;measure();}
function zoom(scale:number,point={x:0,y:0}){if(loaded.value)transform.value=zoomPhoto(transform.value,scale,point,bounds.value);}
function localPoint(event:{clientX:number;clientY:number}){
  const box=stage.value!.getBoundingClientRect();return {x:event.clientX-box.left-box.width/2,y:event.clientY-box.top-box.height/2};
}
function metrics(){const [a,b]=[...pointers.values()];if(!a)return undefined;
  return {center:b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2}:a,distance:b?Math.hypot(a.x-b.x,a.y-b.y):0};}
function down(event:PointerEvent){
  if(!loaded.value||event.pointerType==='mouse'&&event.button!==0)return;
  lastPointerType=event.pointerType;const point=localPoint(event);pointers.set(event.pointerId,point);
  stage.value?.setPointerCapture(event.pointerId);
  if(pointers.size===1){touchStart={...point,time:Date.now()};multiTouch=false;}
  else{multiTouch=true;lastTap=undefined;}
  previous=metrics();
}
function move(event:PointerEvent){
  if(!pointers.has(event.pointerId))return;
  pointers.set(event.pointerId,localPoint(event));const current=metrics()!;
  if(previous){
    const old=transform.value;
    const scale=previous.distance>0&&current.distance>0?Math.max(1,Math.min(5,old.scale*current.distance/previous.distance)):old.scale;
    const ratio=scale/old.scale;
    transform.value=constrainPhoto({scale,x:current.center.x-(previous.center.x-old.x)*ratio,
      y:current.center.y-(previous.center.y-old.y)*ratio},bounds.value);
  }
  previous=current;
}
function up(event:PointerEvent){
  if(!pointers.has(event.pointerId))return;
  const point=localPoint(event);
  if(event.type==='pointerup'&&event.pointerType==='touch'&&!multiTouch&&touchStart&&Date.now()-touchStart.time<300&&Math.hypot(point.x-touchStart.x,point.y-touchStart.y)<12){
    if(lastTap&&Date.now()-lastTap.time<350&&Math.hypot(point.x-lastTap.x,point.y-lastTap.y)<25){zoom(transform.value.scale>1?1:2.5,point);lastTap=undefined;}
    else lastTap={...point,time:Date.now()};
  }
  pointers.delete(event.pointerId);previous=metrics();
  if(stage.value?.hasPointerCapture(event.pointerId))stage.value.releasePointerCapture(event.pointerId);
}
function wheel(event:WheelEvent){const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?viewport.value.height:1);
  zoom(transform.value.scale*Math.exp(-Math.max(-200,Math.min(200,delta))*.004),localPoint(event));}
function keyboard(event:KeyboardEvent){
  if(event.ctrlKey||event.metaKey||event.altKey)return;
  if(['+','=','-','0'].includes(event.key)){
    event.preventDefault();if(event.key==='0')reset();else zoom(transform.value.scale*(event.key==='-'?1/1.5:1.5));
  }else if(event.key.startsWith('Arrow')&&transform.value.scale>1){
    event.preventDefault();const d=50;
    transform.value=constrainPhoto({...transform.value,x:transform.value.x+(event.key==='ArrowLeft'?d:event.key==='ArrowRight'?-d:0),
      y:transform.value.y+(event.key==='ArrowUp'?d:event.key==='ArrowDown'?-d:0)},bounds.value);
  }
}
async function share(){
  const file=photo.value;if(!file||sharing.value)return;
  message.value='';
  try{
    if(!navigator.share||!navigator.canShare?.({files:[file]})){message.value='当前浏览器不支持图片系统分享，请下载图片后分享。';return;}
    sharing.value=true;
    // Call while the click's user activation is still active; never await conversion first.
    await navigator.share({files:[file],title:file.name});
    if(photo.value===file)message.value='已交给系统分享。';
  }catch(error){if(photo.value===file&&(error as Error).name!=='AbortError')message.value='无法打开系统分享，请使用下载图片。';}
  finally{if(photo.value===file)sharing.value=false;}
}
function save(){if(!photo.value)return;try{download(photo.value);message.value='已发起图片下载，可在浏览器下载列表查看。';}
  catch{message.value='暂时无法下载，请尝试系统分享。';}}
onMounted(()=>{observer=new ResizeObserver(measure);if(stage.value)observer.observe(stage.value);});
onUnmounted(()=>{observer?.disconnect();close();});
defineExpose({open,close});
</script>

<template>
  <dialog ref="dialog" class="photo-viewer" aria-label="全屏查看照片" @close="!dialog?.open && cleanup()" @keydown="keyboard">
    <header class="photo-toolbar"><span class="photo-name">{{ photo?.name }}</span><button type="button" autofocus @click="close">关闭</button></header>
    <div ref="stage" class="photo-stage" :class="{'photo-zoomed':transform.scale>1}" @pointerdown="down" @pointermove="move"
      @pointerup="up" @pointercancel="up" @lostpointercapture="up" @wheel.prevent="wheel"
      @dblclick.prevent="lastPointerType !== 'touch' && zoom(transform.scale > 1 ? 1 : 2.5, localPoint($event))">
      <img v-if="url" v-show="loaded && !failed" :src="url" :alt="photo?.name" :style="imageStyle" draggable="false" @load="imageLoaded" @error="failed=true" />
      <p v-if="failed" class="photo-load-note" role="status">当前浏览器无法预览这张图片，仍可分享或下载原文件。</p>
      <p v-else-if="photo && !loaded" class="photo-load-note" role="status">正在打开照片…</p>
    </div>
    <footer class="photo-controls">
      <div class="photo-actions"><button type="button" aria-label="缩小照片" :disabled="!loaded || transform.scale<=1" @click="zoom(transform.scale/1.5)">−</button>
        <output aria-label="照片缩放比例">{{ Math.round(transform.scale*100) }}%</output>
        <button type="button" aria-label="放大照片" :disabled="!loaded || transform.scale>=5" @click="zoom(transform.scale*1.5)">＋</button>
        <button type="button" :disabled="!loaded" @click="reset">适应屏幕</button></div>
      <div class="photo-actions"><button type="button" :disabled="sharing || !photo" @click="share">系统分享</button><button type="button" :disabled="!photo" @click="save">下载图片</button></div>
      <p class="photo-help">双指或双击缩放，放大后拖动查看</p><p v-if="message" class="photo-message" role="status">{{ message }}</p>
    </footer>
  </dialog>
</template>

<style>
.photo-viewer { color-scheme: dark; color: #f6f6f6; background: #101212; border: 0; border-radius: 0; padding: 0; margin: 0; width: 100vw; max-width: none; height: 100dvh; max-height: none; overflow: hidden; }
.photo-viewer[open] { display: grid; grid-template-rows: auto minmax(0,1fr) auto; }
.photo-viewer:modal { overscroll-behavior: contain; }
.photo-viewer::backdrop { background: #101212; overflow: hidden; overscroll-behavior: contain; }
.photo-viewer button { color: #fff; background: #262b29; border-color: #59635e; min-height: 48px; min-width: 48px; }
.photo-viewer button:focus-visible { outline-color: #fff; }
.photo-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: max(10px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) 10px max(16px,env(safe-area-inset-left)); }
.photo-name { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: .875rem; }
.photo-stage { position: relative; overflow: hidden; touch-action: none; user-select: none; min-height: 0; cursor: zoom-in; }
.photo-stage.photo-zoomed { cursor: grab; }
.photo-stage.photo-zoomed:active { cursor: grabbing; }
.photo-stage img { position: absolute; left: 50%; top: 50%; max-width: none; max-height: none; object-fit: contain; transform-origin: center; -webkit-user-drag: none; }
.photo-load-note { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center; }
.photo-controls { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 10px 16px; padding: 12px max(16px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left)); }
.photo-actions { display: flex; align-items: center; gap: 8px; }
.photo-actions output { min-width: 3.25rem; text-align: center; font-variant-numeric: tabular-nums; }
.photo-help, .photo-message { flex-basis: 100%; text-align: center; margin: 0; font-size: .8125rem; color: #c9d0cc; }
@media (max-height: 450px) { .photo-help { display: none; } .photo-controls { padding-top: 6px; gap: 6px; } }
</style>
