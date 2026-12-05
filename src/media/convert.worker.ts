/// <reference lib="webworker" />
import {Input,Output,BlobSource,ALL_FORMATS,Mp4OutputFormat,StreamTarget,Conversion,type DiscardedTrack} from 'mediabunny';
import {outputDimensions,validateOutput} from './policy';
import {mediaDirectory,outputLock} from './storage';
const scope=self as DedicatedWorkerGlobalScope;
let active:Conversion|undefined;let busy=false;let cancelled=false;
const discardReason: Record<DiscardedTrack['reason'], string> = {
 discarded_by_user: '已设为跳过',
 max_track_count_reached: '超过输出轨道数量限制',
 max_track_count_of_type_reached: '超过该类型的输出轨道数量限制',
 unknown_source_codec: '无法识别源编码',
 undecodable_source_codec: '浏览器无法解码源轨道',
 no_encodable_target_codec: '浏览器无法编码所选输出格式',
 cannot_copy: '无法直接复制轨道',
 unknown_maximum_packet_count: '无法确定轨道长度',
};
scope.onmessage=async ({data})=>{
 if(data.type==='cancel'){cancelled=true;await active?.cancel().catch(()=>{});return;}
 if(data.type!=='convert'||busy)return;
 busy=true;cancelled=false;
 const destination = data.destination === 'memory' ? 'nexttime-memory-transcode' : mediaDirectory;
 const id=crypto.randomUUID();const filename=id+'.mp4';const started=performance.now();
 const check=()=>{if(cancelled)throw Error('已取消');};
 let stage = '准备浏览器环境';
 let source: string | undefined;
 const postFailure = (error: unknown) => {
  if (cancelled) {
   scope.postMessage({type:'cancelled',message:'已取消；源文件未修改。'});
  } else {
   const message = error instanceof Error ? error.message : '无法处理当前视频。';
   scope.postMessage({type:'error',stage,message,source});
  }
 };
 try{
  if(!navigator.locks)throw Error('当前浏览器无法安全管理转码文件');
  await navigator.locks.request(destination === mediaDirectory ? outputLock(id) : `${destination}:${id}`,convert);
 }catch(error){postFailure(error);}
 finally{active=undefined;busy=false;}

 async function convert(){
 let dir:FileSystemDirectoryHandle|undefined;let input:Input|undefined;let output:Output|undefined;let sync:any;let writer:FileSystemWritableFileStream|undefined;let closed=false;
 try{
  if(!('VideoEncoder' in scope))throw Error('当前浏览器未提供 WebCodecs 视频编码');
  stage = '打开本地媒体存储';
  dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(destination,{create:true});
  stage = '读取源文件和轨道';
  input=new Input({source:new BlobSource(data.file),formats:ALL_FORMATS});
  const videos=await input.getVideoTracks();const audios=await input.getAudioTracks();
  const videoSummary = videos.map(track => `${track.displayWidth}×${track.displayHeight} ${track.codec ?? '未知编码'}`);
  const audioSummary = await Promise.all(audios.map(track => track.getCodec().catch(() => null)));
  source = `视频 ${videoSummary.join('、') || '无'} · 音频 ${audioSummary.map(codec => codec ?? '未知编码').join('、') || '无'} · 输出 ${data.resolution}p`;
  if (videos.length !== 1) throw Error(`检测到 ${videos.length} 条视频轨。当前只支持单视频轨。`);
  const video = videos[0];
  let selectedAudio = audios[0];
  if (audios.length > 1) {
   stage = '选择回看副本的音轨';
   const decodable = await Promise.all(audios.map((track, index) => audioSummary[index] ? track.canDecode() : false));
   const playable = audios.filter((_, index) => decodable[index]);
   if (playable.length === 0) throw Error('没有可解码的音轨，无法生成有声副本。');
   if (playable.length > 1) throw Error(`检测到 ${playable.length} 条可解码音轨，当前无法确定应保留哪一条。`);
   selectedAudio = playable[0];
  }
  const selectedTracks = selectedAudio ? [video, selectedAudio] : [video];
  const outputAudioCount = selectedAudio ? 1 : 0;
  const skippedAudioTracks = audios.length - outputAudioCount;
  const sourceDuration = await input.computeDuration(selectedTracks);
  const dimensions = outputDimensions(video.displayWidth, video.displayHeight, data.resolution);
  check();
  stage = '创建本地输出文件';
  const handle=await dir.getFileHandle(filename,{create:true});
  sync=await (handle as any).createSyncAccessHandle();
  const close=()=>{if(!closed){sync.flush();sync.close();closed=true;}};
  const stream=new WritableStream({write(chunk){check();const n=sync.write(chunk.data,{at:chunk.position});if(n!==chunk.data.byteLength)throw Error('媒体文件写入不完整');},close,abort(){if(!closed){sync.close();closed=true;}}});
  output=new Output({format:new Mp4OutputFormat({fastStart:'fragmented'}),target:new StreamTarget(stream,{chunked:true,chunkSize:1024*1024})});
  stage = '检查编解码支持';
  active = await Conversion.init({
   input, output, showWarnings: false,
   video: {...dimensions,fit:'contain',codec:'avc',bitrate:data.resolution===720?2500000:4500000,frameRate:30,forceTranscode:true,allowTransformationMetadata:false},
   audio: track => track.id === selectedAudio?.id
    ? {codec:'aac',bitrate:128000,forceTranscode:true}
    : {discard:true},
  });
  check();
  const unexpectedDiscards = active.discardedTracks.filter(({track, reason}) =>
   reason !== 'discarded_by_user' || !track.isAudioTrack() || track.id === selectedAudio?.id);
  if (unexpectedDiscards.length) {
   const details = unexpectedDiscards.map(({track,reason}) => {
    const type = track.isVideoTrack() ? '视频轨' : '音轨';
    return `${type}：${discardReason[reason]}`;
   });
   throw Error(details.join('；'));
  }
  if (!active.isValid) throw Error('无法生成包含所需轨道的副本。');
  stage = '转码并写入副本';
  active.onProgress=(progress)=>scope.postMessage({type:'progress',progress:Math.min(.99,progress)});
  await active.execute();check();close();
  stage = '校验本地副本';
  const file=await handle.getFile();const verify=new Input({source:new BlobSource(file),formats:ALL_FORMATS});
  let duration:number;
  try{duration=await verify.computeDuration();validateOutput(sourceDuration,duration,outputAudioCount,(await verify.getAudioTracks()).length,file.size);if((await verify.getVideoTracks()).length!==1)throw Error('输出缺少视频轨');}finally{verify.dispose();}
  check();
  const report={id,filename,sourceName:data.file.name,sourceBytes:data.file.size,bytes:file.size,sourceDuration,duration,width:dimensions.width,height:dimensions.height,audioTracks:outputAudioCount,skippedAudioTracks,elapsedSeconds:(performance.now()-started)/1000,createdAt:new Date().toISOString()};
  stage = '保存副本记录';
  const meta=await dir.getFileHandle(id+'.json',{create:true});writer=await meta.createWritable();await writer.write(JSON.stringify(report));check();await writer.close();
  scope.postMessage({type:'done',report});
 }catch(error){
  try{await active?.cancel();await output?.cancel();}catch{}
  await writer?.abort().catch(()=>{});
  if(sync&&!closed){try{sync.close();}catch{}}
  if(dir){await dir.removeEntry(filename).catch(()=>{});await dir.removeEntry(id+'.json').catch(()=>{});}
  postFailure(error);
 }finally{input?.dispose();}
 }
};
