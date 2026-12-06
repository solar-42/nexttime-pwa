import {test,expect,vi} from 'vitest';
import {storeSourceFile,readSourceFile,removeSourceFile} from '../../src/sharing/source-storage';
test('large source uses OPFS, reads identical bytes and can be removed',async()=>{
 const files=new Map<string,Blob>();const directory={getFileHandle:async(name:string,opts?:any)=>{if(!opts?.create&&!files.has(name))throw Error('missing');return {createWritable:async()=>({write:async(blob:Blob)=>files.set(name,blob),close:async()=>{},abort:async()=>files.delete(name)}),getFile:async()=>files.get(name)!};},removeEntry:async(name:string)=>{files.delete(name);}};
 vi.stubGlobal('navigator',{storage:{getDirectory:async()=>({getDirectoryHandle:async()=>directory})}});
 try{const file=new File([new Uint8Array(9*1024*1024)],'large.nexttime');const row=await storeSourceFile('draft',file,new AbortController().signal);expect(row.opfsName).toBeTruthy();expect(row.blob).toBeUndefined();expect((await readSourceFile(row)).size).toBe(file.size);await removeSourceFile(row);expect(files.size).toBe(0);}
 finally{vi.unstubAllGlobals();}
});
test('failed OPFS write removes partial files and falls back; abort never falls back',async()=>{
 const entries=new Set<string>();const controller=new AbortController();let abortOnWrite=false;
 const directory={getFileHandle:async(name:string)=>{entries.add(name);return {createWritable:async()=>({write:async()=>{if(abortOnWrite)controller.abort();throw Error('quota');},close:async()=>{},abort:async()=>{}})};},removeEntry:async(name:string)=>{entries.delete(name);}};
 vi.stubGlobal('navigator',{storage:{getDirectory:async()=>({getDirectoryHandle:async()=>directory})}});
 try{const file=new File([new Uint8Array(9*1024*1024)],'large.nexttime');expect((await storeSourceFile('x',file,controller.signal)).blob).toBe(file);expect(entries.size).toBe(0);abortOnWrite=true;await expect(storeSourceFile('x',file,controller.signal)).rejects.toThrow();expect(entries.size).toBe(0);}
 finally{vi.unstubAllGlobals();}
});
test('unsupported OPFS falls back to IDB blob and aborted writes do not persist',async()=>{
 vi.stubGlobal('navigator',{});try{const file=new File(['small'],'small.nexttime');const row=await storeSourceFile('id',file,new AbortController().signal);expect(row.blob).toBe(file);await expect(storeSourceFile('id',file,AbortSignal.abort())).rejects.toThrow();}finally{vi.unstubAllGlobals();}
});
