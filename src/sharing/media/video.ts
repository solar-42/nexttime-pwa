import {Input,Output,BlobSource,ALL_FORMATS,Mp4OutputFormat,BufferTarget,EncodedPacketSink,EncodedVideoPacketSource,EncodedAudioPacketSource} from 'mediabunny';
import {inspectMp4,dimensions} from './inspect';
import {limits} from '../../../shared/sharing/policy';
export async function prepareVideo(blob:Blob,signal:AbortSignal){
 signal.throwIfAborted();const structure=await inspectMp4(blob);
 if(structure.handlers.filter(h=>h==='vide').length!==1||structure.handlers.filter(h=>h==='soun').length>1||structure.handlers.some(h=>!['vide','soun'].includes(h)))throw Error('视频含额外音轨、字幕或数据轨，请先生成单视频轨、至多一条音轨的本机回看副本。');
 const input=new Input({source:new BlobSource(blob),formats:ALL_FORMATS});const target=new BufferTarget();
 const output=new Output({format:new Mp4OutputFormat({fastStart:'in-memory'}),target});
 const abort=()=>{input.dispose();void output.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
 try{
  const videos=await input.getVideoTracks(),audios=await input.getAudioTracks();
  if(videos.length!==1||audios.length!==structure.handlers.length-1)throw Error('无法完整识别所有视频轨道。');
  const video=videos[0];if(await video.getCodec()!=='avc'||audios.length&&await audios[0].getCodec()!=='aac')throw Error('公开视频暂支持 H.264/AAC，请先生成 720p 本机回看副本。');
  const width=await video.getDisplayWidth(),height=await video.getDisplayHeight();dimensions(width,height);
  const duration=await input.computeDuration();if(!Number.isFinite(duration)||duration<=0)throw Error('视频时长无效。');
  const videoConfig=await video.getDecoderConfig();if(!videoConfig)throw Error('视频解码配置缺失。');
  const vs=new EncodedVideoPacketSource('avc');output.addVideoTrack(vs,{rotation:await video.getRotation(),flip:await video.getFlip()});
  const audio=audios[0],audioConfig=audio?await audio.getDecoderConfig():null;const as=audio?new EncodedAudioPacketSource('aac'):null;
  if(as){if(!audioConfig)throw Error('音频解码配置缺失。');output.addAudioTrack(as);}
  // New sources inherit neither global tags nor track names/language/device metadata.
  output.setMetadataTags({creationTime:null});await output.start();
  const copyVideo=async()=>{for await(const packet of new EncodedPacketSink(video).packets()){signal.throwIfAborted();await vs.add(packet,{decoderConfig:videoConfig});}vs.close();};
  const copyAudio=async()=>{if(audio&&as&&audioConfig){for await(const packet of new EncodedPacketSink(audio).packets()){signal.throwIfAborted();await as.add(packet,{decoderConfig:audioConfig});}as.close();}};
  await Promise.all([copyVideo(),copyAudio()]);await output.finalize();signal.throwIfAborted();
  if(!target.buffer||target.buffer.byteLength>limits.videoBytes)throw Error('处理后视频超过 30 MiB。');
  const result=new Blob([target.buffer],{type:'video/mp4'});
  if((await inspectMp4(result)).hasUnexpectedMetadata)throw Error('视频仍含描述性元数据，无法公开，请转换或排除此视频。');
  const verify=new Input({source:new BlobSource(result),formats:ALL_FORMATS});
  try{if(Math.abs(await verify.computeDuration()-duration)>.1||(await verify.getVideoTracks()).length!==1||(await verify.getAudioTracks()).length!==audios.length)throw Error('视频完整性检查失败。');}finally{verify.dispose();}
  return {blob:result,mimeType:'video/mp4',width,height,durationMs:Math.round(duration*1000)};
 }finally{signal.removeEventListener('abort',abort);input.dispose();if(output.state!=='finalized')await output.cancel().catch(()=>{});}
}
