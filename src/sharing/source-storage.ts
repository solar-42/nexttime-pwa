export interface SourceRow {id:string;name:string;blob?:Blob;opfsName?:string}
const directoryName='nexttime-sharing-drafts';
async function directory(){return (await navigator.storage.getDirectory()).getDirectoryHandle(directoryName,{create:true});}

/** Immutable filenames keep an interrupted replacement from damaging a saved source. */
export async function storeSourceFile(id:string,file:File,signal:AbortSignal):Promise<SourceRow>{
 signal.throwIfAborted();
 if(file.size<=8*1024*1024||typeof navigator.storage?.getDirectory!=='function')return {id,name:file.name,blob:file};
 const opfsName=crypto.randomUUID()+'.nexttime';let dir:FileSystemDirectoryHandle|undefined;let writer:FileSystemWritableFileStream|undefined;
 try{
  dir=await directory();signal.throwIfAborted();const handle=await dir.getFileHandle(opfsName,{create:true});
  writer=await handle.createWritable();signal.throwIfAborted();await writer.write(file);signal.throwIfAborted();await writer.close();writer=undefined;signal.throwIfAborted();
  return {id,name:file.name,opfsName};
 }catch{
  await writer?.abort().catch(()=>{});await dir?.removeEntry(opfsName).catch(()=>{});signal.throwIfAborted();
  return {id,name:file.name,blob:file};
 }
}
export async function readSourceFile(row:SourceRow):Promise<Blob>{
 if(row.blob)return row.blob;
 if(!row.opfsName)throw Error('草稿源文件缺失，请重新选择原来的同一文件。');
 try{return await (await (await directory()).getFileHandle(row.opfsName)).getFile();}
 catch{throw Error('草稿源文件缺失，请重新选择原来的同一文件。');}
}
export async function removeSourceFile(row:SourceRow):Promise<void>{
 if(!row.opfsName)return;
 try{await (await directory()).removeEntry(row.opfsName);}
 catch(error){if(!(error instanceof DOMException&&error.name==='NotFoundError'))throw error;}
}
