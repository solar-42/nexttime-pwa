import {test,expect,beforeAll} from 'vitest';
import sharp from 'sharp';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {inspectImage,inspectMediaMetadata,inspectMp4} from '../../src/sharing/media/inspect';
import {prepareVideo} from '../../src/sharing/media/video';
const root='artifacts/public-sharing/media';
beforeAll(()=>{
 mkdirSync(root,{recursive:true});
 execFileSync('ffmpeg',['-y','-f','lavfi','-i','color=c=red:size=160x90:rate=10:duration=1','-f','lavfi','-i','sine=frequency=440:duration=1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-metadata','location=+31.20+121.50/','-metadata','title=SECRET_DEVICE','-metadata','creation_time=2024-01-02T03:04:05Z','-metadata:s:v:0','handler_name=SECRET_TRACK',`${root}/private.mp4`],{stdio:'ignore'});
 execFileSync('ffmpeg',['-y','-i',`${root}/private.mp4`,'-i',`${root}/private.mp4`,'-map','0:v','-map','0:a','-map','1:a','-c','copy',`${root}/multiple.mp4`],{stdio:'ignore'});
});
test('checks dimensions and MIME before decoding and detects EXIF metadata',async()=>{
 const jpg=await sharp({create:{width:40,height:20,channels:3,background:'red'}}).withMetadata({orientation:6}).withExif({IFD0:{Make:'SECRET_DEVICE'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'31/1 12/1 0/1'}}).jpeg().toBuffer();
 const blob=new Blob([jpg],{type:'image/jpeg'});
 expect(await inspectImage(blob)).toMatchObject({width:40,height:20,mimeType:'image/jpeg'});
 expect((await inspectMediaMetadata(blob)).hasUnexpectedMetadata).toBe(true);
 await expect(inspectImage(new Blob([jpg],{type:'image/png'}))).rejects.toThrow('类型');
 const png=await sharp({create:{width:1,height:1,channels:4,background:'transparent'}}).png().toBuffer();png.writeUInt32BE(20000,16);
 await expect(inspectImage(new Blob([png],{type:'image/png'}))).rejects.toThrow('尺寸');
});
test('rejects unsupported, truncated and animated inputs',async()=>{
 await expect(inspectImage(new Blob(['fake'],{type:'image/jpeg'}))).rejects.toThrow();
 const png=await sharp({create:{width:1,height:1,channels:4,background:'transparent'}}).png().toBuffer();
 const anim=Buffer.concat([png.subarray(0,33),Buffer.from([0,0,0,8]),Buffer.from('acTL'),Buffer.alloc(12),png.subarray(33)]);
 await expect(inspectImage(new Blob([anim],{type:'image/png'}))).rejects.toThrow('动画');
 await expect(inspectImage(new Blob([png.subarray(0,30)],{type:'image/png'}))).rejects.toThrow();
});
test('video remux removes global and track metadata while preserving tracks and duration',async()=>{
 const source=new Blob([readFileSync(`${root}/private.mp4`)],{type:'video/mp4'});
 expect((await inspectMediaMetadata(source)).hasUnexpectedMetadata).toBe(true);
 const output=await prepareVideo(source,new AbortController().signal);
 expect(await inspectMp4(output.blob)).toMatchObject({handlers:['vide','soun'],hasUnexpectedMetadata:false});
 expect(await output.blob.text()).not.toContain('SECRET_');
 expect(await output.blob.text()).not.toContain('+31.20');
 expect(output.durationMs).toBeGreaterThanOrEqual(990);
 expect(output.width).toBe(160);expect(output.height).toBe(90);
 writeFileSync(`${root}/clean.mp4`,Buffer.from(await output.blob.arrayBuffer()));
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_format','-show_streams','-of','json',`${root}/clean.mp4`],{encoding:'utf8'}));
 expect(probe.streams.map((s:any)=>s.codec_name)).toEqual(['h264','aac']);
 expect(JSON.stringify([probe.format.tags,...probe.streams.map((s:any)=>s.tags)])).not.toMatch(/SECRET_|creation_time|location/);
 const packets=(file:string)=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_packets','-show_data_hash','sha256','-of','json',file],{encoding:'utf8'})).packets.map((p:any)=>`${p.stream_index}:${p.data_hash}`).sort();
 expect(packets(`${root}/clean.mp4`)).toEqual(packets(`${root}/private.mp4`));
});
test('never silently drops additional tracks and respects cancellation',async()=>{
 const source=new Blob([readFileSync(`${root}/multiple.mp4`)],{type:'video/mp4'});
 await expect(prepareVideo(source,new AbortController().signal)).rejects.toThrow('音轨');
 const cancelled=AbortSignal.abort();await expect(prepareVideo(source,cancelled)).rejects.toThrow();
 const unknown=Buffer.from(readFileSync(`${root}/private.mp4`));const handler=unknown.indexOf('soun');expect(handler).toBeGreaterThan(0);unknown.write('zzzz',handler);
 await expect(prepareVideo(new Blob([unknown],{type:'video/mp4'}),new AbortController().signal)).rejects.toThrow('数据轨');
});
test('video remux preserves display rotation',async()=>{
 execFileSync('ffmpeg',['-y','-display_rotation:v:0','90','-i',`${root}/private.mp4`,'-c','copy',`${root}/rotated.mp4`],{stdio:'ignore'});
 const result=await prepareVideo(new Blob([readFileSync(`${root}/rotated.mp4`)],{type:'video/mp4'}),new AbortController().signal);
 writeFileSync(`${root}/rotated-clean.mp4`,Buffer.from(await result.blob.arrayBuffer()));
 const rotation=(file:string)=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8'})).streams[0].side_data_list.find((s:any)=>s.side_data_type==='Display Matrix').rotation;
 expect(rotation(`${root}/rotated-clean.mp4`)).toBe(rotation(`${root}/rotated.mp4`));expect(result.width).toBe(90);expect(result.height).toBe(160);
});

import {stripEncodedImageMetadata} from '../../src/sharing/media/image';
test('removes metadata inserted by image encoders after reencoding',async()=>{
 const bytes=await sharp({create:{width:20,height:40,channels:3,background:'red'}}).withMetadata().jpeg().toBuffer();
 const clean=await stripEncodedImageMetadata(new Blob([bytes],{type:'image/jpeg'}));
 expect((await inspectImage(clean)).hasUnexpectedMetadata).toBe(false);
 expect(await sharp(Buffer.from(await clean.arrayBuffer())).metadata()).toMatchObject({width:20,height:40});
});
