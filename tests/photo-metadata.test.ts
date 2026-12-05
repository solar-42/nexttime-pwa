import { expect, test, vi } from 'vitest';
import { exifLocalTime, readPhotoMetadata, fillPhotoFields } from '../src/memories/photo-metadata';

test('keeps the camera wall-clock time without timezone conversion and rejects invalid dates',()=>{
  expect(exifLocalTime('2026:11:30 19:35:42')).toBe('2026-11-30T19:35');
  for(const value of ['2026:02:30 19:35:42','0000:00:00 00:00:00','2026:11:30 25:35:42',undefined])expect(exifLocalTime(value)).toBe('');
});

// Minimal synthetic JPEG containing EXIF date and public Beijing coordinates.
function photo(){
  const tiff=new Uint8Array(200);const v=new DataView(tiff.buffer);
  tiff.set([73,73,42,0,8,0,0,0]);
  const entry=(offset:number,tag:number,type:number,count:number,value:number)=>{v.setUint16(offset,tag,true);v.setUint16(offset+2,type,true);v.setUint32(offset+4,count,true);v.setUint32(offset+8,value,true);};
  v.setUint16(8,2,true);entry(10,0x8769,4,1,38);entry(22,0x8825,4,1,76);
  v.setUint16(38,1,true);entry(40,0x9003,2,20,56);tiff.set(new TextEncoder().encode('2026:11:30 19:35:42\0'),56);
  v.setUint16(76,4,true);entry(78,1,2,2,78);entry(90,2,5,3,130);entry(102,3,2,2,69);entry(114,4,5,3,154);
  [39,54,28,116,23,50].forEach((number,i)=>{v.setUint32(130+i*8,number,true);v.setUint32(134+i*8,1,true);});
  const payload=new Uint8Array(6+tiff.length);payload.set([69,120,105,102,0,0]);payload.set(tiff,6);
  return new File([new Uint8Array([255,216,255,225,(payload.length+2)>>8,(payload.length+2)&255]),payload,new Uint8Array([255,217])],'fixture.jpg',{type:'image/jpeg'});
}
test('reads real EXIF bytes and treats malformed or metadata-free photos as optional',async()=>{
  const metadata=await readPhotoMetadata(photo());
  expect(metadata.time).toBe('2026-11-30T19:35');
  expect(metadata.point?.lat).toBeCloseTo(39+54/60+28/3600);
  expect(metadata.point?.lng).toBeCloseTo(116+23/60+50/3600);
  expect(metadata.point?.system).toBe('WGS84');
  expect(await readPhotoMetadata(new File(['bad'],'bad.jpg',{type:'image/jpeg'}))).toEqual({});
});
const point={lng:116.397,lat:39.908,system:'WGS84' as const};
const images=[new File(['a'],'a.jpg',{type:'image/jpeg'}),new File(['b'],'b.jpg',{type:'image/jpeg'})];
test('fills fields independently from the first usable photos and never requests a location for an existing place',async()=>{
  const draft={time:'',place:''};const locate=vi.fn(async()=> '北京市东城区');
  const read=vi.fn().mockResolvedValueOnce({time:'2026-11-30T19:35'}).mockResolvedValueOnce({point});
  await fillPhotoFields(images,draft,new AbortController().signal,{read,locate});
  expect(draft).toEqual({time:'2026-11-30T19:35',place:'北京市东城区'});expect(locate).toHaveBeenCalledOnce();
  locate.mockClear();draft.time='';
  await fillPhotoFields(images,draft,new AbortController().signal,{read:async()=>({time:'2026-11-30T20:00',point}),locate});
  expect(draft.time).toBe('2026-11-30T20:00');expect(locate).not.toHaveBeenCalled();
});
test('preserves manual edits made during lookup and ignores cancelled results',async()=>{
  for(const cancel of [false,true]){
    const controller=new AbortController();const draft={time:'',place:''};
    let finish!:(value:string)=>void;
    const locate=vi.fn(()=>new Promise<string>(resolve=>{finish=resolve;}));
    const task=fillPhotoFields(images,draft,controller.signal,{read:async()=>({point}),locate});
    await vi.waitFor(()=>expect(locate).toHaveBeenCalledOnce());
    if(cancel)controller.abort();else draft.place='我填写的位置';
    finish('自动地址');await task;
    expect(draft.place).toBe(cancel?'':'我填写的位置');
  }
});
test('keeps EXIF time when address lookup fails',async()=>{
  const draft={time:'',place:''};
  const result=await fillPhotoFields(images,draft,new AbortController().signal,{read:async()=>({time:'2026-11-30T20:00',point}),locate:async()=>{throw Error('offline');}});
  expect(draft).toEqual({time:'2026-11-30T20:00',place:''});expect(result.locationFailed).toBe(true);
});
