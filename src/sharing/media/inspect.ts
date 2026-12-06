import {limits} from '../../../shared/sharing/policy';
const ascii=(b:Uint8Array,a:number,n:number)=>String.fromCharCode(...b.subarray(a,a+n));
export function dimensions(width:number,height:number){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>limits.side||height>limits.side||width*height>limits.pixels)throw Error('图片尺寸过大或无效，请先缩小图片。');
}
export interface ImageInfo {width:number;height:number;mimeType:string;hasUnexpectedMetadata:boolean}
export async function inspectImage(blob:Blob):Promise<ImageInfo>{
 if(blob.size>limits.photoBytes)throw Error('单张照片上限 10 MiB。');
 const b=new Uint8Array(await blob.arrayBuffer()),v=new DataView(b.buffer);let width=0,height=0,mimeType='',metadata=false;
 if(b[0]===255&&b[1]===216){
  mimeType='image/jpeg';let p=2,ended=false;
  while(p<b.length){if(b[p++]!==255)throw Error('JPEG 结构不完整。');while(b[p]===255)p++;const marker=b[p++];
   if(marker===217){ended=true;break;}if(marker===218){ended=b[b.length-2]===255&&b[b.length-1]===217;break;}
   if(p+2>b.length)throw Error('JPEG 已截断。');const n=v.getUint16(p);if(n<2||p+n>b.length)throw Error('JPEG 已截断。');
   if(marker>=192&&marker<=195){if(n<8)throw Error('JPEG 尺寸缺失。');height=v.getUint16(p+3);width=v.getUint16(p+5);}
   if(marker>=224&&marker<=239||marker===254){
    if(marker===226&&ascii(b,p+2,4)==='MPF\0')throw Error('暂不支持多页照片，请导出单张静态图。');
    if(marker!==224&&marker!==238)metadata=true;
   }p+=n;
  }if(!ended)throw Error('JPEG 已截断或含多余数据。');
 }else if(b.length>=8&&ascii(b,1,3)==='PNG'&&b[0]===137){
  mimeType='image/png';let p=8,ended=false;
  while(p+12<=b.length){const n=v.getUint32(p),type=ascii(b,p+4,4);if(p+12+n>b.length)throw Error('PNG 已截断。');
   if(type==='IHDR'){if(n!==13)throw Error('PNG 头无效。');width=v.getUint32(p+8);height=v.getUint32(p+12);}
   if(type==='acTL')throw Error('暂不支持动画照片，请导出静态图。');
   if(!['IHDR','PLTE','IDAT','IEND','tRNS','sRGB','gAMA','cHRM','pHYs'].includes(type))metadata=true;
   p+=12+n;if(type==='IEND'){ended=p===b.length;break;}
  }if(!ended)throw Error('PNG 已截断或含多余数据。');
 }else if(b.length>=20&&ascii(b,0,4)==='RIFF'&&ascii(b,8,4)==='WEBP'){
  mimeType='image/webp';if(v.getUint32(4,true)+8!==b.length)throw Error('WebP 已截断。');
  for(let p=12;p+8<=b.length;){const type=ascii(b,p,4),n=v.getUint32(p+4,true),q=p+8;if(q+n>b.length)throw Error('WebP 已截断。');
   if(type==='ANIM'||type==='ANMF'||type==='VP8X'&&(b[q]&2))throw Error('暂不支持动画照片，请导出静态图。');
   if(type==='VP8X'&&n>=10){width=1+b[q+4]+(b[q+5]<<8)+(b[q+6]<<16);height=1+b[q+7]+(b[q+8]<<8)+(b[q+9]<<16);}
   if(type==='VP8 '&&n>=10){width=v.getUint16(q+6,true)&16383;height=v.getUint16(q+8,true)&16383;}
   if(type==='VP8L'&&n>=5){const bits=v.getUint32(q+1,true);width=(bits&16383)+1;height=((bits>>>14)&16383)+1;}
   if(['EXIF','XMP ','ICCP'].includes(type))metadata=true;p=q+n+(n%2);
  }
 }else throw Error('暂不支持这张照片，请先转为 JPEG、PNG 或静态 WebP 后再公开。');
 if(blob.type&&blob.type!==mimeType)throw Error('照片内容与声明的类型不一致。');
 dimensions(width,height);return {width,height,mimeType,hasUnexpectedMetadata:metadata};
}
export interface Mp4Info {handlers:string[];hasUnexpectedMetadata:boolean}
/** Inspect every container branch, including tracks the media reader may not recognise. */
export async function inspectMp4(blob:Blob):Promise<Mp4Info>{
 if(blob.size>limits.videoBytes)throw Error('单个视频上限 30 MiB。');
 const b=new Uint8Array(await blob.arrayBuffer()),v=new DataView(b.buffer);let count=0,ftyp=false,moov=false,metadata=false;const handlers:string[]=[];
 function walk(start:number,end:number,depth:number){
  if(depth>12)throw Error('视频容器层级过深。');
  for(let p=start;p<end;){if(p+8>end||++count>100000)throw Error('视频容器不完整。');let n=v.getUint32(p),header=8;const type=ascii(b,p+4,4);
   if(n===1){if(p+16>end)throw Error('视频容器不完整。');const big=v.getBigUint64(p+8);if(big>BigInt(end-p))throw Error('视频容器无效。');n=Number(big);header=16;}if(n===0)n=end-p;
   if(n<header||p+n>end)throw Error('视频容器不完整。');const q=p+header;
   if(type==='ftyp')ftyp=true;if(type==='moov')moov=true;
   if(['udta','meta','uuid','XMP_','ilst'].includes(type))metadata=true;
   if(type==='hdlr'){if(q+24>p+n)throw Error('视频轨道头不完整。');const handler=ascii(b,q+8,4);handlers.push(handler);const name=ascii(b,q+24,p+n-q-24).replace(/\0/g,'');if(name&&!['VideoHandler','SoundHandler','Video','Audio','MediabunnyVideoHandler','MediabunnySoundHandler'].includes(name))metadata=true;}
   if(['mvhd','tkhd','mdhd'].includes(type)){const len=b[q]===1?16:8;if(q+4+len>p+n)throw Error('视频时间头不完整。');if(b.subarray(q+4,q+4+len).some(x=>x!==0))metadata=true;}
   if(['moov','trak','mdia','minf','stbl','edts','dinf','mvex','moof','traf'].includes(type))walk(q,p+n,depth+1);
   p+=n;
  }
 }
 walk(0,b.length,0);if(!ftyp||!moov)throw Error('仅支持完整的 MP4/MOV 视频，请先生成本机回看副本。');
 return {handlers,hasUnexpectedMetadata:metadata};
}
export async function inspectMediaMetadata(blob:Blob){
 const result=blob.type.startsWith('image/')?await inspectImage(blob):await inspectMp4(blob);
 // We deliberately do not extract sensitive values. Presence is sufficient to reject an output.
 return {location:null,device:null,hasUnexpectedMetadata:result.hasUnexpectedMetadata};
}
