import { loadAmap } from './sdk';
import { mapPoints } from './coordinates';
import type { Point } from '../memories/places';

export async function photoAddress(point:Point,signal:AbortSignal):Promise<string>{
  signal.throwIfAborted();
  const sdk=await loadAmap();signal.throwIfAborted();
  const [converted]=await mapPoints(sdk,[point]);signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const abort=()=>finish(new DOMException('Cancelled','AbortError'));
    const timer=setTimeout(()=>finish(Error('照片地点查询超时，可手动填写。')),15000);
    let settled=false;
    function finish(error?:Error,address=''){
      if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);
      error?reject(error):resolve(address);
    }
    signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted){abort();return;}
    try {
      new sdk.Geocoder({extensions:'base',radius:100}).getAddress([converted.lng,converted.lat],(status,result)=>{
        if(status!=='complete'||typeof result==='string'||!result.regeocode?.formattedAddress?.trim()){
          finish(Error('未能查到照片地址，可手动填写。'));return;
        }
        finish(undefined,result.regeocode.formattedAddress);
      });
    }catch {finish(Error('照片地点查询暂不可用，可手动填写。'));}
  });
}
