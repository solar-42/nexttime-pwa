import {afterEach,expect,test,vi} from 'vitest';
import {prepareAttachment} from '../src/memories/media';
import {readPreferences,settingsKey} from '../src/memories/preferences';
afterEach(()=>vi.unstubAllGlobals());
test('requests 720p for every new memory video, including devices with old 1080p preferences',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify({resolution:1080})});
 expect(readPreferences().resolution).toBe(720);
 const posted=vi.fn();const terminate=vi.fn();
 vi.stubGlobal('navigator',{storage:{getDirectory:async()=>({getDirectoryHandle:async()=>({})})}});
 vi.stubGlobal('Worker',class{onmessage?:Function;terminate=terminate;postMessage(data:unknown){posted(data);this.onmessage?.({data:{type:'error',message:'测试停止'}});}});
 const file=new File(['video'],'clip.mov',{type:'video/quicktime'});
 await expect(prepareAttachment(file,()=>{})).rejects.toThrow('测试停止');
 expect(posted).toHaveBeenCalledWith({type:'convert',file,resolution:720,destination:'memory'});
 expect(terminate).toHaveBeenCalled();
});
