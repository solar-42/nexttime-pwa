import {inspectImage,dimensions} from './inspect';
import {limits} from '../../../shared/sharing/policy';
export async function prepareImage(blob:Blob,signal:AbortSignal){
 signal.throwIfAborted();const info=await inspectImage(blob);
 if(typeof createImageBitmap!=='function'||typeof OffscreenCanvas==='undefined')throw Error('此浏览器无法安全处理照片，请换用支持离屏画布的浏览器。');
 const bitmap=await createImageBitmap(blob,{imageOrientation:'from-image'});
 let canvas:OffscreenCanvas|undefined;
 try{
  signal.throwIfAborted();dimensions(bitmap.width,bitmap.height);
  if(bitmap.width*bitmap.height!==info.width*info.height)throw Error('解码照片尺寸与文件头不一致。');
  canvas=new OffscreenCanvas(bitmap.width,bitmap.height);const context=canvas.getContext('2d');if(!context)throw Error('无法创建照片处理画布。');
  context.drawImage(bitmap,0,0);const mimeType=info.mimeType==='image/jpeg'?'image/jpeg':'image/png';
  const result=await stripEncodedImageMetadata(await canvas.convertToBlob({type:mimeType,quality:.92}));signal.throwIfAborted();
  if(result.size>limits.photoBytes)throw Error('处理后照片超过 10 MiB，请先缩小照片。');
  if((await inspectImage(result)).hasUnexpectedMetadata)throw Error('照片仍含元数据，无法公开。');
  return {blob:result,mimeType,width:bitmap.width,height:bitmap.height,durationMs:null};
 }finally{bitmap.close();if(canvas){canvas.width=1;canvas.height=1;}}
}

/** Only call on our own canvas output: orientation has already been applied to pixels. */
export async function stripEncodedImageMetadata(blob:Blob):Promise<Blob>{
 await inspectImage(blob);
 const b=new Uint8Array(await blob.arrayBuffer()),v=new DataView(b.buffer);const parts:BlobPart[]=[];
 if(blob.type==='image/jpeg'){
  parts.push(b.slice(0,2));let p=2;
  while(p<b.length){const start=p;while(b[p]===255)p++;const marker=b[p++];
   if(marker===218||marker===217){parts.push(b.slice(start));break;}
   const n=v.getUint16(p);const end=p+n;
   if(!(marker>=224&&marker<=239)&&marker!==254)parts.push(b.slice(start,end));
   p=end;
  }
 }else if(blob.type==='image/png'){
  parts.push(b.slice(0,8));for(let p=8;p<b.length;){const n=v.getUint32(p),type=String.fromCharCode(...b.slice(p+4,p+8));if(['IHDR','PLTE','IDAT','IEND','tRNS','sRGB','gAMA','cHRM','pHYs'].includes(type))parts.push(b.slice(p,p+n+12));p+=n+12;}
 }else throw Error('无法清理此编码输出。');
 return new Blob(parts,{type:blob.type});
}
