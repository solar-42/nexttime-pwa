import {afterEach,expect,test,vi} from 'vitest';
import {photoAddress} from '../src/amap/geocoding';
import {loadAmap} from '../src/amap/sdk';
import type {SDK} from '../src/amap/sdk';
vi.mock('../src/amap/sdk',()=>({loadAmap:vi.fn()}));
afterEach(()=>vi.restoreAllMocks());
test('converts EXIF WGS84 coordinates before reverse geocoding and extracts the formatted address',async()=>{
 const getAddress=vi.fn((point,done)=>done('complete',{regeocode:{formattedAddress:'北京市东城区'}}));
 const convertFrom=vi.fn((points,system,done)=>done('complete',{locations:[{getLng:()=>116.41,getLat:()=>39.91}]}));
 vi.mocked(loadAmap).mockResolvedValue({convertFrom,Geocoder:class{getAddress=getAddress;}} as unknown as SDK);
 expect(await photoAddress({lng:116.401,lat:39.901,system:'WGS84'},new AbortController().signal)).toBe('北京市东城区');
 expect(convertFrom.mock.calls[0].slice(0,2)).toEqual([[[116.401,39.901]],'gps']);
 expect(getAddress.mock.calls[0][0]).toEqual([116.41,39.91]);
});
test('rejects missing addresses and cancelled requests without accepting a late callback',async()=>{
 let callback:(status:string,result:unknown)=>void=()=>{};
 const getAddress=vi.fn((point,done)=>{callback=done;});
 vi.mocked(loadAmap).mockResolvedValue({Geocoder:class{getAddress=getAddress;}} as unknown as SDK);
 const point={lng:116.41,lat:39.91,system:'GCJ-02' as const};
 const failed=photoAddress(point,new AbortController().signal);
 const assertion=expect(failed).rejects.toThrow('未能查到');
 await vi.waitFor(()=>expect(getAddress).toHaveBeenCalledOnce());callback('no_data',{});await assertion;
 getAddress.mockClear();const controller=new AbortController();const cancelled=photoAddress(point,controller.signal);
 const aborted=expect(cancelled).rejects.toMatchObject({name:'AbortError'});
 await vi.waitFor(()=>expect(getAddress).toHaveBeenCalledOnce());controller.abort();callback('complete',{regeocode:{formattedAddress:'晚到的地址'}});await aborted;
});
